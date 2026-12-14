import { BadRequestException, type ExecutionContext } from '@nestjs/common';
import { of } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { JsonDepthInterceptor, jsonDepth, MAX_JSON_DEPTH } from './json-depth.interceptor';

const nested = (levels: number) => {
  const root: Record<string, unknown> = {};
  let node = root;
  for (let i = 1; i < levels; i += 1) node = node.a = {} as Record<string, unknown>;
  return root;
};
const http = (body: unknown) =>
  ({
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => ({ body }) }),
  }) as unknown as ExecutionContext;

describe('jsonDepth', () => {
  it.each<[unknown, number]>([
    [undefined, 0],
    [null, 0],
    ['x', 0],
    [{}, 1],
    [[], 1],
    [{ a: [1, { b: 2 }] }, 3],
    [nested(10), 10],
  ])('%j has depth %i', (value, depth) => expect(jsonDepth(value)).toBe(depth));

  it('stops counting past the limit and never overflows the stack', () => {
    expect(jsonDepth(nested(100_000), 5)).toBe(6);
  });
});

describe('JsonDepthInterceptor', () => {
  const interceptor = new JsonDepthInterceptor();
  const next = { handle: () => of('ok') };

  it('lets a body at the limit through', () => {
    expect(() => interceptor.intercept(http(nested(MAX_JSON_DEPTH)), next)).not.toThrow();
  });

  it('answers 400 one level past it', () => {
    expect(() => interceptor.intercept(http(nested(MAX_JSON_DEPTH + 1)), next)).toThrow(
      BadRequestException,
    );
  });

  it('accepts wide but shallow bodies', () => {
    const wide = { items: Array.from({ length: 10_000 }, (_, i) => ({ i })) };
    expect(() => interceptor.intercept(http(wide), next)).not.toThrow();
  });
});
