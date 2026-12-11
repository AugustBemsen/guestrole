import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LEGAL_DOCUMENTS, LEGAL_FINAL } from '@guestrole/shared';
import { describe, expect, it } from 'vitest';

/** GR-33: the policy text in content/legal must carry the versions users accept, so they can't drift. */
const dir = join(__dirname, '../../../../../content/legal');

function frontMatter(file: string): Record<string, string> {
  const text = readFileSync(join(dir, file), 'utf8');
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!match) throw new Error(`${file} has no front matter`);
  return Object.fromEntries(
    match[1]!.split('\n').map((line) => {
      const [key, ...rest] = line.split(':');
      return [
        key!.trim(),
        rest
          .join(':')
          .trim()
          .replace(/^'(.*)'$/, '$1'),
      ];
    }),
  );
}

describe('content/legal', () => {
  it('has exactly one file per policy page', () => {
    expect(readdirSync(dir).sort()).toEqual(LEGAL_DOCUMENTS.map((d) => `${d.slug}.mdx`).sort());
  });

  it.each(LEGAL_DOCUMENTS.map((d) => [d.slug, d] as const))(
    '%s front matter matches the shared config',
    (slug, doc) => {
      const fm = frontMatter(`${slug}.mdx`);
      expect(fm).toEqual({
        slug: doc.slug,
        screen: doc.screen,
        title: doc.title,
        version: doc.version,
        effectiveDate: doc.effectiveDate,
        draft: String(!LEGAL_FINAL),
      });
      expect(Number.isNaN(Date.parse(doc.effectiveDate))).toBe(false);
      expect(doc.effectiveDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    },
  );
});
