/**
 * @dataui/crud filter operators (GR-52), shared by the API's filter guard, the api-client query builder and every
 * app that filters a CRUD list (web, studio, admin). `…L` variants are case-insensitive.
 */
export const CrudOperator = {
  Eq: '$eq',
  Ne: '$ne',
  Gt: '$gt',
  Lt: '$lt',
  Gte: '$gte',
  Lte: '$lte',
  Starts: '$starts',
  Ends: '$ends',
  Cont: '$cont',
  Excl: '$excl',
  In: '$in',
  NotIn: '$notin',
  IsNull: '$isnull',
  NotNull: '$notnull',
  Between: '$between',
  EqL: '$eqL',
  NeL: '$neL',
  StartsL: '$startsL',
  EndsL: '$endsL',
  ContL: '$contL',
  ExclL: '$exclL',
  InL: '$inL',
  NotInL: '$notinL',
} as const;
export type CrudOperator = (typeof CrudOperator)[keyof typeof CrudOperator];

/** Every operator the API accepts. */
export const CRUD_OPERATORS: readonly CrudOperator[] = Object.values(CrudOperator);

/** Compile to LIKE: the value is matched literally (wildcards escaped). */
export const CRUD_LIKE_OPERATORS: readonly CrudOperator[] = [
  CrudOperator.Starts,
  CrudOperator.Ends,
  CrudOperator.Cont,
  CrudOperator.Excl,
  CrudOperator.StartsL,
  CrudOperator.EndsL,
  CrudOperator.ContL,
  CrudOperator.ExclL,
];

/** Case-insensitive: compare LOWER(column) with the lower-cased value. */
export const CRUD_LOWER_OPERATORS: readonly CrudOperator[] = [
  CrudOperator.EqL,
  CrudOperator.NeL,
  CrudOperator.InL,
  CrudOperator.NotInL,
  CrudOperator.StartsL,
  CrudOperator.EndsL,
  CrudOperator.ContL,
  CrudOperator.ExclL,
];

/** LIKE or LOWER(): text columns only. */
export const CRUD_TEXT_OPERATORS: readonly CrudOperator[] = [
  ...new Set([...CRUD_LIKE_OPERATORS, ...CRUD_LOWER_OPERATORS]),
];

/** Take a list of values. */
export const CRUD_LIST_OPERATORS: readonly CrudOperator[] = [
  CrudOperator.In,
  CrudOperator.NotIn,
  CrudOperator.InL,
  CrudOperator.NotInL,
];

/** Take no value. */
export const CRUD_NULL_OPERATORS: readonly CrudOperator[] = [
  CrudOperator.IsNull,
  CrudOperator.NotNull,
];
