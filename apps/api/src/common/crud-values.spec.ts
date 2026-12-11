import { describe, expect, it } from 'vitest';
import { escapeLike, normalizeSearch } from './crud-field-guard.interceptor';
import { checkCondition, type ColumnKind } from './crud-values';

const kinds: Record<string, ColumnKind> = {
  uuid: { type: 'uuid' },
  date: { type: 'date' },
  bool: { type: 'bool' },
  int: { type: 'int', min: -2147483648, max: 2147483647 },
  number: { type: 'number' },
  string: { type: 'string' },
  json: { type: 'json' },
  enum: { type: 'enum', values: ['draft', 'casting_open'] },
};
const check = (kind: keyof typeof kinds, operator: string, value?: unknown) =>
  checkCondition({ field: 'f', operator, value }, kinds[kind]!);

describe('checkCondition', () => {
  it('accepts values each column type can hold', () => {
    expect(check('uuid', '$eq', '0190a8c4-1d2e-7a3b-9c4d-5e6f7a8b9c0d')).toBeNull();
    expect(check('date', '$gte', new Date('2026-12-10'))).toBeNull();
    expect(check('date', '$lt', '2026-12-10T10:00:00.123+01:00')).toBeNull();
    expect(check('bool', '$eq', false)).toBeNull();
    expect(check('int', '$between', [0, 2147483647])).toBeNull();
    expect(check('number', '$gt', 1.5)).toBeNull();
    expect(check('string', '$cont', 'ada')).toBeNull();
    expect(check('string', '$eq', 42)).toBeNull();
    expect(check('enum', '$in', ['draft', 'casting_open'])).toBeNull();
    expect(check('json', '$isnull')).toBeNull();
    expect(check('uuid', '$eq', null)).toBeNull(); // {"f": null} is IS NULL
  });

  it.each([
    ['uuid', '$eq', 'nope'],
    ['uuid', '$eq', 123],
    ['uuid', '$starts', '0190'],
    ['date', '$eq', 'nope'],
    ['date', '$eq', 1700000000],
    ['date', '$eq', '2026-02-30T25:00'],
    ['date', '$eq', new Date('invalid')],
    ['bool', '$eq', 'true'],
    ['bool', '$eq', 1],
    ['int', '$eq', 1.5],
    ['int', '$eq', 2147483648],
    ['int', '$eq', '7'],
    ['number', '$eq', Number.POSITIVE_INFINITY],
    ['number', '$eq', 'NaN'],
    ['enum', '$eq', 'nope'],
    ['enum', '$cont', 'dra'],
    ['json', '$eq', '[]'],
    ['json', '$cont', 'x'],
    ['string', '$eq', 'a\u0000b'],
    ['string', '$eq', { $gt: 1 }],
    ['string', '$in', []],
    ['string', '$in', 'a'],
    ['string', '$in', Array.from({ length: 101 }, () => 'a')],
    ['string', '$between', ['a']],
    ['string', '$eq', ['a', 'b']],
    ['string', '$contArr', ['a']],
    ['string', '$regex', '.*'],
    ['string', '$eq', undefined],
  ] as const)('rejects %s %s %j', (kind, operator, value) => {
    expect(check(kind, operator, value)).toEqual(expect.any(String));
  });
});

describe('normalizeSearch', () => {
  it('escapes LIKE wildcards and lowercases LOWER() comparisons, anywhere in the tree', () => {
    const search = {
      $and: [
        { slug: { $cont: '100%_\\' } },
        { $or: [{ name: { $eqL: 'ADA' } }, { name: { $inL: ['BO', 'Cy'] } }] },
        { name: { $startsL: 'A_' } },
        { id: { $eq: 'A%' } },
      ],
    };
    normalizeSearch(search);
    expect(search.$and[0]).toEqual({ slug: { $cont: '100\\%\\_\\\\' } });
    expect(search.$and[1]).toEqual({
      $or: [{ name: { $eqL: 'ada' } }, { name: { $inL: ['bo', 'cy'] } }],
    });
    expect(search.$and[2]).toEqual({ name: { $startsL: 'a\\_' } });
    expect(search.$and[3]).toEqual({ id: { $eq: 'A%' } });
  });

  it('escapeLike leaves ordinary text alone', () => {
    expect(escapeLike('ada lovelace')).toBe('ada lovelace');
  });
});
