import { describe, expect, it } from 'vitest';
import { RESERVED_SLUGS, SLUG_PATTERN, slugBase, slugCandidates } from './slug';

describe('creator slugs', () => {
  it.each([
    ['Ada', 'ada'],
    ["Zoë O'Neil", 'zoe-oneil'],
    ['  Night  Shift Films!! ', 'night-shift-films'],
    ['Al', 'al-creator'],
    ['🎬', 'creator'],
    ['x'.repeat(80), 'x'.repeat(30)],
  ])('%s -> %s', (name, slug) => {
    expect(slugBase(name)).toBe(slug);
    expect(slug).toMatch(SLUG_PATTERN);
  });

  it('never offers a reserved slug and every candidate is valid', () => {
    for (const reserved of RESERVED_SLUGS) {
      const candidates = slugCandidates(reserved);
      expect(candidates).not.toContain(reserved);
      for (const c of candidates) expect(c).toMatch(SLUG_PATTERN);
    }
    expect(slugCandidates('Ada')[0]).toBe('ada');
    expect(new Set(slugCandidates('Ada', 5)).size).toBe(5);
  });
});
