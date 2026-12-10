import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { CrudRequest, MergedCrudOptions, QueryOptions } from '@dataui/crud';
import type { Observable } from 'rxjs';
import { DataSource, type EntityMetadata, type EntityTarget, type ObjectLiteral } from 'typeorm';
import { checkCondition, columnKind, type ColumnKind, type QueryFilter } from './crud-values';

const PARSED_CRUD_REQUEST_KEY = 'NESTJSX_PARSED_CRUD_REQUEST_KEY';
const CRUD_OPTIONS_METADATA = 'NESTJSX_CRUD_OPTIONS_METADATA';

type ParsedCrud = CrudRequest & { options: MergedCrudOptions };

/**
 * Guards every @dataui/crud read route. Runs after CrudRequestInterceptor.
 *
 * 1. Fields: @dataui/crud applies `query.allow` / `query.exclude` to the selected columns only, so a client
 *    could still filter or sort on a private column and learn its value by elimination. Any `filter`, `or`,
 *    `s` or `sort` field the controller does not allow (including fields of joined relations) is a 400.
 * 2. Values: a filter value Postgres can't cast (`id||$eq||nope`, a bad date or boolean, an unknown enum
 *    value, a LIKE on a uuid or jsonb column) used to reach the database and come back as a 500. Each
 *    condition is checked against the column's type first and answers a 400 instead (crud-values.ts).
 * 3. Paging: negative `limit`, `offset` or `page` is a 400 (Postgres rejects them with a 500).
 * 4. Soft deletes: `include_deleted` is refused. Deleted rows (closed accounts) are never public.
 * 5. Literal matching: @dataui/crud pastes the value into a LIKE pattern, so `$cont||%` matched every row,
 *    and it compares `LOWER(column)` with the value as sent, so `$eqL||ADA` matched nothing. The final search
 *    gets LIKE wildcards escaped and the *L operators' values lowercased (normalizeSearch).
 */
@Injectable()
export class CrudFieldGuardInterceptor implements NestInterceptor {
  private readonly kinds = new Map<string, ColumnKind | null>();

  constructor(private readonly dataSource: DataSource) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Record<string, unknown>>();
    const crud = req[PARSED_CRUD_REQUEST_KEY] as ParsedCrud | undefined;
    if (crud) {
      const { parsed, options } = crud;
      const search = rawSearch(req);
      const fields = [
        ...parsed.filter.map((f) => f.field),
        ...parsed.or.map((f) => f.field),
        ...parsed.sort.map((s) => s.field),
        ...searchFields(search),
      ];
      const denied = fields.filter((f) => !isAllowed(f, options.query ?? {}));
      if (denied.length) {
        throw new BadRequestException(
          `Cannot filter or sort on: ${[...new Set(denied)].join(', ')}`,
        );
      }
      for (const name of ['limit', 'offset', 'page'] as const) {
        const value = parsed[name];
        if (value !== undefined && value !== null && (!Number.isInteger(value) || value < 0)) {
          throw new BadRequestException(`Invalid ${name}. A whole number of 0 or more expected`);
        }
      }
      if (parsed.includeDeleted) {
        throw new BadRequestException('include_deleted is not supported');
      }
      const metadata = this.dataSource.getMetadata(crudModel(context));
      const conditions = [...parsed.filter, ...parsed.or, ...searchConditions(search)];
      for (const condition of conditions) {
        const problem = checkCondition(condition, this.kindOf(metadata, condition.field));
        if (problem)
          throw new BadRequestException(`Invalid filter on ${condition.field}: ${problem}`);
      }
      normalizeSearch(parsed.search);
    }
    return next.handle();
  }

  private kindOf(metadata: EntityMetadata, field: string): ColumnKind | null {
    const key = `${metadata.name}.${field}`;
    if (!this.kinds.has(key)) this.kinds.set(key, columnKind(metadata, field));
    return this.kinds.get(key) ?? null;
  }
}

const LIKE_OPERATORS = new Set([
  '$starts',
  '$ends',
  '$cont',
  '$excl',
  '$startsL',
  '$endsL',
  '$contL',
  '$exclL',
]);
const LOWER_OPERATORS = new Set([
  '$eqL',
  '$neL',
  '$inL',
  '$notinL',
  '$startsL',
  '$endsL',
  '$contL',
  '$exclL',
]);

/** Escapes LIKE wildcards; backslash is Postgres' default LIKE escape character. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Rewrites the parsed search in place (it is what the CRUD service queries with): LIKE values become
 * literal, and values compared with LOWER(column) are lowercased.
 */
export function normalizeSearch(node: unknown): void {
  if (Array.isArray(node)) return node.forEach(normalizeSearch);
  if (!node || typeof node !== 'object' || node instanceof Date) return;
  const record = node as Record<string, unknown>;
  for (const [key, value] of Object.entries(record)) {
    if (LIKE_OPERATORS.has(key) || LOWER_OPERATORS.has(key)) {
      const fix = (v: unknown) => {
        if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') return v;
        let text = String(v);
        if (LOWER_OPERATORS.has(key)) text = text.toLowerCase();
        return LIKE_OPERATORS.has(key) ? escapeLike(text) : text;
      };
      record[key] = Array.isArray(value) ? value.map(fix) : fix(value);
    } else {
      normalizeSearch(value);
    }
  }
}

/** The entity behind a @Crud() controller (the request options don't carry the model). */
function crudModel(context: ExecutionContext): EntityTarget<ObjectLiteral> {
  const crudOptions = Reflect.getMetadata(CRUD_OPTIONS_METADATA, context.getClass()) as
    { model: { type: EntityTarget<ObjectLiteral> } } | undefined;
  if (!crudOptions) throw new Error(`${context.getClass().name} is not a @Crud() controller`);
  return crudOptions.model.type;
}

function rawSearch(req: Record<string, unknown>): unknown {
  const s = (req.query as Record<string, unknown> | undefined)?.s;
  if (typeof s !== 'string') return undefined;
  try {
    return JSON.parse(s);
  } catch {
    return undefined; // the CRUD parser already rejected it
  }
}

/** Field names in a `s` JSON condition: every key that is not an `$operator`. */
function searchFields(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(searchFields);
  if (!node || typeof node !== 'object') return [];
  return Object.entries(node).flatMap(([key, value]) =>
    key.startsWith('$') ? searchFields(value) : [key, ...searchFields(value)],
  );
}

/**
 * The conditions in a `s` JSON search, as filters. `{"slug": "ada"}` is `$eq`; `{"slug": {"$in": [...]}}`
 * one condition per operator; `$and` / `$or` arrays and a field's nested `$or` object are walked.
 */
function searchConditions(node: unknown, field?: string): QueryFilter[] {
  if (Array.isArray(node)) return node.flatMap((n) => searchConditions(n, field));
  if (node === null || typeof node !== 'object' || node instanceof Date) {
    return field ? [{ field, operator: '$eq', value: node }] : [];
  }
  return Object.entries(node).flatMap(([key, value]) => {
    if (!key.startsWith('$')) return searchConditions(value, key);
    if (key === '$and' || key === '$or') return searchConditions(value, field);
    return field ? [{ field, operator: key, value }] : [];
  });
}

function allowedBy(field: string, opts: { allow?: string[]; exclude?: string[] }): boolean {
  if (opts.exclude?.includes(field)) return false;
  if (field === 'id') return true;
  return !opts.allow || opts.allow.includes(field);
}

function isAllowed(field: string, query: QueryOptions): boolean {
  const dot = field.lastIndexOf('.');
  if (dot === -1) return allowedBy(field, query);
  const relation = field.slice(0, dot);
  const join = query.join?.[relation];
  return Boolean(join) && allowedBy(field.slice(dot + 1), join ?? {});
}
