import { CondOperator } from '@dataui/crud-request';
import { describe, expect, it } from 'vitest';
import { CrudOperator, crudQueryString } from './query-string';

interface Row {
  id: string;
  handle: string;
  isActive: boolean;
  createdAt: string;
}

describe('crudQueryString', () => {
  it('writes repeated params in the form the server parses', () => {
    const qs = decodeURIComponent(
      crudQueryString<Row>({
        fields: ['handle'],
        filter: [
          { field: 'isActive', operator: '$eq', value: true },
          { field: 'handle', operator: '$starts', value: 'a' },
        ],
        sort: [{ field: 'createdAt', order: 'DESC' }],
        limit: 10,
      }),
    );
    expect(qs).toContain('fields=handle');
    expect(qs).toContain('filter=isActive||$eq||true');
    expect(qs).toContain('filter=handle||$starts||a');
    expect(qs).toContain('sort=createdAt,DESC');
    expect(qs).toContain('limit=10');
    expect(qs).not.toMatch(/\[\d+\]/);
  });

  it('returns an empty string with no options', () => {
    expect(crudQueryString()).toBe('');
  });
});

describe('CrudOperator (shared enum)', () => {
  it('matches the operators @dataui/crud parses, minus the array ones the API refuses', () => {
    const library = Object.values(CondOperator).sort();
    const ours = Object.values(CrudOperator).sort();
    expect(ours.every((op) => (library as string[]).includes(op))).toBe(true);
    expect(library.filter((op) => !(ours as string[]).includes(op))).toEqual([
      '$contArr',
      '$intersectsArr',
    ]);
  });
});
