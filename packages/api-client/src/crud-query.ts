/**
 * Builds @dataui/crud query params so callers ask for only what they need:
 *   crudQuery({ fields: ['id', 'handle'], filter: [['isActive', '$eq', true]], sort: ['createdAt', 'DESC'], limit: 10 })
 * Pass the result as the params of a generated getMany hook.
 */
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

export type CrudFilter<T> = [field: keyof T & string, op: CrudOperator, value?: unknown];

export interface CrudQuery<T> {
  fields?: (keyof T & string)[];
  filter?: CrudFilter<T>[];
  or?: CrudFilter<T>[];
  sort?: [keyof T & string, 'ASC' | 'DESC'][];
  join?: string[];
  limit?: number;
  page?: number;
  offset?: number;
}

const encodeFilter = ([field, op, value]: CrudFilter<unknown>) =>
  value === undefined
    ? `${field}||${op}`
    : `${field}||${op}||${Array.isArray(value) ? value.join(',') : String(value)}`;

export interface CrudParams {
  fields?: string[];
  filter?: string[];
  or?: string[];
  sort?: string[];
  join?: string[];
  limit?: number;
  page?: number;
  offset?: number;
}

/** Output fits any generated `List<Entity>Params`. */
export function crudQuery<T>(q: CrudQuery<T>): CrudParams {
  const params: CrudParams = {};
  if (q.fields?.length) params.fields = q.fields;
  if (q.filter?.length) params.filter = q.filter.map((f) => encodeFilter(f as CrudFilter<unknown>));
  if (q.or?.length) params.or = q.or.map((f) => encodeFilter(f as CrudFilter<unknown>));
  if (q.sort?.length) params.sort = q.sort.map(([f, d]) => `${f},${d}`);
  if (q.join?.length) params.join = q.join;
  if (q.limit !== undefined) params.limit = q.limit;
  if (q.page !== undefined) params.page = q.page;
  if (q.offset !== undefined) params.offset = q.offset;
  return params;
}
