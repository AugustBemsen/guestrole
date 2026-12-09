import { RequestQueryBuilder } from '@dataui/crud-request';

/** @dataui/crud filter operators. `…L` variants are case-insensitive. */
export type CrudOperator =
  | '$eq'
  | '$ne'
  | '$gt'
  | '$lt'
  | '$gte'
  | '$lte'
  | '$starts'
  | '$ends'
  | '$cont'
  | '$excl'
  | '$in'
  | '$notin'
  | '$isnull'
  | '$notnull'
  | '$between'
  | '$eqL'
  | '$neL'
  | '$startsL'
  | '$endsL'
  | '$contL'
  | '$exclL'
  | '$inL'
  | '$notinL';

export interface CrudFilter<T> {
  field: keyof T & string;
  operator: CrudOperator;
  value?: unknown;
}

export interface CrudQuery<T> {
  /** Only these columns come back (`id` always does). */
  fields?: (keyof T & string)[];
  filter?: CrudFilter<T>[];
  or?: CrudFilter<T>[];
  sort?: { field: keyof T & string; order: 'ASC' | 'DESC' }[];
  join?: string[];
  limit?: number;
  page?: number;
  offset?: number;
}

const REPEATED = ['filter', 'or', 'sort', 'join'];

/**
 * RequestQueryBuilder writes repeated params as `filter[0]=…`, but the
 * @dataui/crud server parser only reads `filter=…`. Without this, filters and
 * sorts are silently ignored and the full list comes back.
 */
function normalizeIndexedArrayParams(query: string): string {
  return REPEATED.reduce(
    (out, key) => out.replace(new RegExp(`${key}%5B\\d+%5D=`, 'g'), `${key}=`),
    query,
  );
}

/** Builds a `?`-prefixed query string for a @dataui/crud GET route, or '' if empty. */
export function crudQueryString<T>(q: CrudQuery<T> = {}): string {
  const qb = RequestQueryBuilder.create();
  if (q.fields?.length) qb.select(q.fields);
  for (const f of q.filter ?? [])
    qb.setFilter({ field: f.field, operator: f.operator, value: f.value });
  for (const f of q.or ?? []) qb.setOr({ field: f.field, operator: f.operator, value: f.value });
  for (const s of q.sort ?? []) qb.sortBy({ field: s.field, order: s.order });
  for (const j of q.join ?? []) qb.setJoin({ field: j });
  if (q.limit !== undefined) qb.setLimit(q.limit);
  if (q.page !== undefined) qb.setPage(q.page);
  if (q.offset !== undefined) qb.setOffset(q.offset);
  const query = normalizeIndexedArrayParams(qb.query());
  return query ? `?${query}` : '';
}
