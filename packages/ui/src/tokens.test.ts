import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { colors, containers, radii } from './tokens';

const theme = readFileSync(join(import.meta.dirname, 'theme.css'), 'utf8');

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const cssVar = (name: string) =>
  new RegExp(`--${name}:\\s*([^;]+);`).exec(theme)?.[1]?.trim().toLowerCase();

describe('tokens.ts mirrors theme.css', () => {
  it.each(Object.entries(colors))('color %s', (name, value) => {
    expect(cssVar(`color-${kebab(name)}`)).toBe(value);
  });
  it.each(Object.entries(radii))('radius %s', (name, value) => {
    expect(cssVar(`radius-${name}`)).toBe(`${value}px`);
  });
  it.each(Object.entries(containers))('container %s', (name, value) => {
    expect(cssVar(`container-${name}`)).toBe(`${value}px`);
  });
  it('declares no colour that tokens.ts lacks', () => {
    const declared = [...theme.matchAll(/--color-([a-z-]+):/g)].map((m) => m[1]);
    expect(declared.sort()).toEqual(Object.keys(colors).map(kebab).sort());
  });
});
