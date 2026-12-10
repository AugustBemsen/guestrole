import type { EntityMetadata } from 'typeorm';
import type { ColumnMetadata } from 'typeorm/metadata/ColumnMetadata';

/**
 * Type checks for @dataui/crud filter values (GR-52), so a value Postgres can't cast is a 400, not a 500.
 * Used by CrudFieldGuardInterceptor on every CRUD read route.
 */
/** One filter condition, as @dataui/crud parses it. */
export interface QueryFilter {
  field: string;
  operator: string;
  value?: unknown;
}

export type ColumnKind =
  | { type: 'uuid' | 'date' | 'bool' | 'number' | 'string' | 'json' }
  | { type: 'int'; min: number; max: number }
  | { type: 'enum'; values: string[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** ISO 8601 date or date-time, the only date format clients should send. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

const INT_RANGES: Record<string, [number, number]> = {
  smallint: [-32768, 32767],
  int2: [-32768, 32767],
  int: [-2147483648, 2147483647],
  integer: [-2147483648, 2147483647],
  int4: [-2147483648, 2147483647],
  bigint: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
  int8: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
};

/** Operators that compile to LIKE or LOWER(): text columns only. */
const TEXT_OPERATORS = new Set([
  '$starts',
  '$ends',
  '$cont',
  '$excl',
  '$eqL',
  '$neL',
  '$startsL',
  '$endsL',
  '$contL',
  '$exclL',
  '$inL',
  '$notinL',
]);
const LIST_OPERATORS = new Set(['$in', '$notin', '$inL', '$notinL']);
const NULL_OPERATORS = new Set(['$isnull', '$notnull']);
const KNOWN_OPERATORS = new Set([
  ...TEXT_OPERATORS,
  ...LIST_OPERATORS,
  ...NULL_OPERATORS,
  '$eq',
  '$ne',
  '$gt',
  '$lt',
  '$gte',
  '$lte',
  '$between',
]);

/** The kind of the column behind a filter field (`slug`, or `relation.field` for joins). */
export function columnKind(metadata: EntityMetadata, field: string): ColumnKind | null {
  const parts = field.split('.');
  let entity: EntityMetadata | undefined = metadata;
  for (const relation of parts.slice(0, -1)) {
    entity = entity?.findRelationWithPropertyPath(relation)?.inverseEntityMetadata;
  }
  const column = entity?.findColumnWithPropertyPath(parts[parts.length - 1]!);
  return column ? kindOf(column) : null;
}

function kindOf(column: ColumnMetadata): ColumnKind {
  const type = column.type;
  if (typeof type === 'function') {
    if (type === Boolean) return { type: 'bool' };
    if (type === Number) return { type: 'number' };
    if (type === Date) return { type: 'date' };
    return { type: 'string' };
  }
  const name = String(type).toLowerCase();
  if (name === 'uuid') return { type: 'uuid' };
  if (name === 'enum' || name === 'simple-enum') {
    return { type: 'enum', values: (column.enum ?? []).map(String) };
  }
  if (name.startsWith('timestamp') || name === 'date' || name === 'datetime')
    return { type: 'date' };
  if (name === 'boolean' || name === 'bool') return { type: 'bool' };
  const range = INT_RANGES[name];
  if (range) return { type: 'int', min: range[0], max: range[1] };
  if (
    ['numeric', 'decimal', 'real', 'float', 'double precision', 'float4', 'float8'].includes(name)
  ) {
    return { type: 'number' };
  }
  if (name === 'json' || name === 'jsonb' || name === 'simple-json' || column.isArray) {
    return { type: 'json' };
  }
  return { type: 'string' };
}

/** Why a filter can't run against this column, or null when it can. */
export function checkCondition(condition: QueryFilter, kind: ColumnKind | null): string | null {
  const { operator, value } = condition;
  if (!KNOWN_OPERATORS.has(operator)) return `operator ${operator} is not supported`;
  if (NULL_OPERATORS.has(operator)) return null;
  // An unknown field is caught by the allow-list check; nothing to type-check here.
  if (!kind) return null;
  if (kind.type === 'json') return 'only $isnull and $notnull work on this field';
  if (TEXT_OPERATORS.has(operator) && kind.type !== 'string') {
    return `${operator} only works on text fields`;
  }
  // `{"field": null}` in a search means IS NULL.
  if (value === null && (operator === '$eq' || operator === '$ne')) return null;

  let values: unknown[];
  if (LIST_OPERATORS.has(operator)) {
    if (!Array.isArray(value) || value.length === 0) return `${operator} needs a non-empty list`;
    if (value.length > 100) return `${operator} takes at most 100 values`;
    values = value;
  } else if (operator === '$between') {
    if (!Array.isArray(value) || value.length !== 2) return '$between needs exactly two values';
    values = value;
  } else {
    if (Array.isArray(value)) return `${operator} takes one value`;
    values = [value];
  }
  for (const v of values) {
    const problem = checkValue(v, kind);
    if (problem) return problem;
  }
  return null;
}

function checkValue(value: unknown, kind: ColumnKind): string | null {
  if (value === null || value === undefined) return 'a value is required';
  if (typeof value === 'object' && !(value instanceof Date))
    return 'nested values are not supported';
  if (typeof value === 'string' && value.includes('\u0000'))
    return 'values cannot contain NUL bytes';
  switch (kind.type) {
    case 'uuid':
      return typeof value === 'string' && UUID.test(value) ? null : 'a UUID is expected';
    case 'date':
      if (value instanceof Date)
        return Number.isNaN(value.getTime()) ? 'an ISO date is expected' : null;
      return typeof value === 'string' && ISO_DATE.test(value) && !Number.isNaN(Date.parse(value))
        ? null
        : 'an ISO date is expected';
    case 'bool':
      return typeof value === 'boolean' ? null : 'true or false is expected';
    case 'int':
      return typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= kind.min &&
        value <= kind.max
        ? null
        : 'a whole number is expected';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? null : 'a number is expected';
    case 'enum':
      return kind.values.includes(String(value))
        ? null
        : `one of ${kind.values.join(', ')} is expected`;
    case 'string':
      // The CRUD parser turns `123`, `true` and ISO dates into numbers, booleans and Dates.
      return typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        value instanceof Date
        ? null
        : 'text is expected';
    default:
      return null;
  }
}
