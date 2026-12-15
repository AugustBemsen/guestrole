import { LEGAL_DOCUMENTS, type LegalDocumentSlug } from '@guestrole/shared';

/**
 * The policy text (W05 to W08) is `content/legal/<slug>.mdx`, which the API's
 * content test ties to the versions users accept. The files are plain prose:
 * front matter, one `#` title, `##` sections and paragraphs. The parser below
 * supports exactly that and throws on anything else, so richer markup can't
 * slip in and render as raw characters.
 */
const FILES = import.meta.glob<string>('../../../../../content/legal/*.mdx', {
  query: '?raw',
  import: 'default',
  eager: true,
});

export interface LegalSection {
  /** Anchor id, from the heading. */
  id: string;
  title: string;
  paragraphs: string[];
}

export interface LegalContent {
  slug: LegalDocumentSlug;
  sections: LegalSection[];
}

const UNSUPPORTED = [
  { test: /^\s*([-*+]|\d+[.)])\s/, what: 'lists' },
  { test: /^\s*>/, what: 'block quotes' },
  { test: /^\s*\|/, what: 'tables' },
  { test: /^\s*###/, what: 'headings below ##' },
  { test: /^\s*</, what: 'JSX or HTML' },
  { test: /\*\*|__|`|\]\(/, what: 'inline markup' },
];

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function parseLegalMdx(slug: LegalDocumentSlug, source: string): LegalContent {
  const body = source
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .trim();
  const sections: LegalSection[] = [];
  for (const block of body.split(/\n\s*\n/)) {
    const text = block.trim();
    if (!text || /^# /.test(text)) continue;
    // The draft notice is shown by the page from LEGAL_FINAL, not from the file.
    if (/^_[^_]+_$/.test(text)) continue;
    if (text.startsWith('## ')) {
      const title = text.slice(3).trim();
      sections.push({ id: slugify(title), title, paragraphs: [] });
      continue;
    }
    const problem = UNSUPPORTED.find((rule) => text.split('\n').some((l) => rule.test.test(l)));
    if (problem) throw new Error(`content/legal/${slug}.mdx: ${problem.what} are not supported`);
    const current = sections.at(-1);
    if (!current) throw new Error(`content/legal/${slug}.mdx: text before the first ## section`);
    current.paragraphs.push(text.replace(/\s*\n\s*/g, ' '));
  }
  return { slug, sections };
}

export const LEGAL_CONTENT = Object.fromEntries(
  LEGAL_DOCUMENTS.map((doc) => {
    const source = FILES[`../../../../../content/legal/${doc.slug}.mdx`];
    if (source === undefined) throw new Error(`content/legal/${doc.slug}.mdx is missing`);
    return [doc.slug, parseLegalMdx(doc.slug, source)];
  }),
) as Record<LegalDocumentSlug, LegalContent>;
