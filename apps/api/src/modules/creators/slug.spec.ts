import { describe, expect, it } from 'vitest';
import { RESERVED_SLUGS, SLUG_PATTERN, slugBase, slugCandidates, slugProblem } from './slug';

describe('creator slugs', () => {
  it.each([
    ['ada', null],
    ['night-shift-films', null],
    ['a1b', null],
    ['ab', 'invalid'], // too short
    ['a'.repeat(31), 'invalid'], // too long
    ['a'.repeat(30), null],
    ['Ada', 'invalid'], // uppercase
    ['1ada', 'invalid'], // leading digit
    ['-ada', 'invalid'],
    ['ada-', 'invalid'],
    ['ada_lovelace', 'invalid'],
    ['admin', 'reserved'],
    ['support', 'reserved'],
    ['www', 'reserved'],
    ['cast', 'reserved'],
  ])('%s -> %s', (slug, problem) => {
    expect(slugProblem(slug)).toBe(problem);
  });

  it.each([
    ['Ada', 'ada'],
    ["Zoë O'Neil", 'zoe-oneil'],
    ['  Night  Shift Films!! ', 'night-shift-films'],
    ['Al', 'al-creator'],
    ['🎬', 'creator'],
    ['2Pac Films', 'c2pac-films'],
    ['x'.repeat(80), 'x'.repeat(30)],
  ])('generates %s -> %s', (name, slug) => {
    expect(slugBase(name)).toBe(slug);
    expect(slug).toMatch(SLUG_PATTERN);
  });

  it('never offers a reserved or invalid slug', () => {
    for (const name of [...RESERVED_SLUGS, 'x'.repeat(80), '9', 'A B C']) {
      const candidates = slugCandidates(name);
      expect(candidates).toHaveLength(5);
      for (const c of candidates) expect(slugProblem(c)).toBeNull();
    }
    expect(slugCandidates('Ada')[0]).toBe('ada');
    expect(new Set(slugCandidates('Ada', 5)).size).toBe(5);
  });
});
