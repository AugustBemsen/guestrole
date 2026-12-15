import { LEGAL_DOCUMENTS } from '@guestrole/shared';
import { describe, expect, it } from 'vitest';
import { LEGAL_CONTENT, parseLegalMdx, slugify } from './legal-content';

describe('legal content', () => {
  it('has sections and text for every policy page', () => {
    for (const doc of LEGAL_DOCUMENTS) {
      const content = LEGAL_CONTENT[doc.slug];
      expect(content.sections.length, doc.slug).toBeGreaterThan(0);
      for (const section of content.sections) {
        expect(section.paragraphs.length, `${doc.slug}: ${section.title}`).toBeGreaterThan(0);
      }
      const ids = content.sections.map((s) => s.id);
      expect(new Set(ids).size, `${doc.slug} anchors are unique`).toBe(ids.length);
    }
  });

  it('drops front matter, comments, the title and the draft line', () => {
    const parsed = parseLegalMdx(
      'terms',
      '---\nslug: terms\n---\n\n{/* note */}\n\n# Terms\n\n_Draft._\n\n## Fees & Payouts\n\nLine one\nline two.\n',
    );
    expect(parsed.sections).toEqual([
      { id: 'fees-and-payouts', title: 'Fees & Payouts', paragraphs: ['Line one line two.'] },
    ]);
  });

  it.each([
    ['- a list item', 'lists'],
    ['Some **bold** text', 'inline markup'],
    ['A [link](https://example.com)', 'inline markup'],
    ['<Banner />', 'JSX or HTML'],
  ])('refuses markup it cannot render: %s', (line, what) => {
    expect(() => parseLegalMdx('terms', `## Section\n\n${line}\n`)).toThrow(what);
  });

  it('refuses text before the first section', () => {
    expect(() => parseLegalMdx('terms', 'Loose text.\n')).toThrow('before the first');
  });

  it('makes readable anchors', () => {
    expect(slugify('AI Content and Likeness Policy')).toBe('ai-content-and-likeness-policy');
  });
});
