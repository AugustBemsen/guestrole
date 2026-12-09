import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { CrudRequest, MergedCrudOptions, QueryOptions } from '@dataui/crud';
import type { Observable } from 'rxjs';

const PARSED_CRUD_REQUEST_KEY = 'NESTJSX_PARSED_CRUD_REQUEST_KEY';

type ParsedCrud = CrudRequest & { options: MergedCrudOptions };

/**
 * @dataui/crud applies `query.allow` / `query.exclude` to the selected columns
 * only: a client can still filter or sort on a private column and learn its
 * value by elimination. This interceptor runs after CrudRequestInterceptor on
 * every read route and rejects any `filter`, `or`, `s` or `sort` field the
 * controller does not allow (including fields of joined relations).
 */
@Injectable()
export class CrudFieldGuardInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Record<string, unknown>>();
    const crud = req[PARSED_CRUD_REQUEST_KEY] as ParsedCrud | undefined;
    if (crud) {
      const { parsed, options } = crud;
      const fields = [
        ...parsed.filter.map((f) => f.field),
        ...parsed.or.map((f) => f.field),
        ...parsed.sort.map((s) => s.field),
        ...searchFields(rawSearch(req)),
      ];
      const denied = fields.filter((f) => !isAllowed(f, options.query ?? {}));
      if (denied.length) {
        throw new BadRequestException(
          `Cannot filter or sort on: ${[...new Set(denied)].join(', ')}`,
        );
      }
    }
    return next.handle();
  }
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
