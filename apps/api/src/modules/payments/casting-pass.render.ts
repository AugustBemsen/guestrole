import { readFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';

/** What a casting pass shows (GR-37). Never personal photos, the fan's name or email. */
export interface CastingPassData {
  project: string;
  creator: string;
  role: string;
  spotNumber: number | null;
  orderRef: string;
  /** Project artwork as a PNG data URI, already resized; null shows the brand block instead. */
  artwork: string | null;
}

export const PASS_WIDTH = 1080;
export const PASS_HEIGHT = 1350;
const MARGIN = 72;

/** Longest text shown per field; satori also clamps by lines. Keeps render time bounded. */
const MAX_CHARS = { project: 140, creator: 80, role: 80 } as const;

const SUBSETS = [
  'latin',
  'latin-ext',
  'cyrillic',
  'cyrillic-ext',
  'greek',
  'greek-ext',
  'vietnamese',
] as const;

type Font = { name: string; data: Buffer; weight: 400 | 700; style: 'normal' };
let fonts: Font[] | null = null;
let covered: [number, number][] | null = null;

/** Inter in every subset @fontsource ships. Satori falls back across them per character. */
function loadFonts(): Font[] {
  fonts ??= SUBSETS.flatMap((subset) =>
    ([400, 700] as const).map((weight) => ({
      name: 'Inter',
      weight,
      style: 'normal' as const,
      data: readFileSync(
        require.resolve(`@fontsource/inter/files/inter-${subset}-${weight}-normal.woff`),
      ),
    })),
  );
  return fonts;
}

/** Code point ranges those fonts draw, from @fontsource's unicode.json. */
function coverage(): [number, number][] {
  if (!covered) {
    const ranges = JSON.parse(
      readFileSync(require.resolve('@fontsource/inter/unicode.json'), 'utf8'),
    ) as Record<string, string>;
    covered = SUBSETS.flatMap((subset) =>
      ranges[subset].split(',').map((part): [number, number] => {
        const [from, to] = part.replace(/^U\+/, '').split('-');
        return [parseInt(from, 16), parseInt(to ?? from, 16)];
      }),
    );
  }
  return covered;
}

// eslint-disable-next-line no-control-regex
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g;

const drawable = (char: string) => {
  const cp = char.codePointAt(0)!;
  return coverage().some(([from, to]) => cp >= from && cp <= to);
};

/**
 * Plain text for the pass: control characters and undrawable characters out, whitespace collapsed, cut to `max` characters (by code
 * point, so an emoji or accent is never split). Satori lays text out as text, so markup is never interpreted.
 */
export function passText(value: string | null | undefined, max: number): string {
  const clean = Array.from(
    // Control characters, zero-width and bidi overrides become spaces.
    (value ?? '').replace(INVISIBLE, ' '),
  )
    // Characters the fonts can't draw (emoji, CJK, Arabic…) are left out rather than shown as boxes.
    .filter(drawable)
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(clean);
  return chars.length > max
    ? `${chars
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`
    : clean;
}

type Node = { type: string; props: Record<string, unknown> };
const h = (type: string, style: Record<string, unknown>, ...children: unknown[]): Node => ({
  type,
  props: { style, children: children.length === 1 ? children[0] : children },
});

function card(d: CastingPassData): Node {
  const clamp = (lines: number) => ({
    display: 'block',
    width: PASS_WIDTH - 2 * MARGIN,
    lineClamp: lines,
    overflow: 'hidden',
  });
  // Explicit sizes, no padding: satori's layout does not subtract padding from a fixed width.
  const inner = PASS_WIDTH - 2 * MARGIN;
  return h(
    'div',
    {
      width: PASS_WIDTH,
      height: PASS_HEIGHT,
      display: 'flex',
      backgroundColor: '#0f0f14',
      color: '#ffffff',
      fontFamily: 'Inter',
    },
    h(
      'div',
      {
        width: inner,
        height: PASS_HEIGHT - 2 * MARGIN,
        margin: MARGIN,
        display: 'flex',
        flexDirection: 'column',
      },
      h(
        'div',
        {
          width: inner,
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: 34,
          fontWeight: 700,
        },
        h('div', { display: 'flex', letterSpacing: 2 }, 'GUESTROLE'),
        h('div', { display: 'flex', color: '#f5c518' }, 'CASTING PASS'),
      ),
      d.artwork
        ? {
            type: 'img',
            props: {
              src: d.artwork,
              width: inner,
              height: 560,
              style: {
                marginTop: 48,
                width: inner,
                height: 560,
                borderRadius: 24,
                objectFit: 'cover',
              },
            },
          }
        : h(
            'div',
            {
              marginTop: 48,
              width: inner,
              height: 560,
              borderRadius: 24,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: '#1c1c26',
              color: '#f5c518',
              fontSize: 120,
              fontWeight: 700,
            },
            'GR',
          ),
      h(
        'div',
        { marginTop: 48, fontSize: 30, color: '#a0a0b0', display: 'flex' },
        'YOU ARE CAST AS',
      ),
      h('div', { marginTop: 12, fontSize: 72, fontWeight: 700, ...clamp(2) }, d.role),
      h('div', { marginTop: 24, fontSize: 40, ...clamp(2) }, d.project),
      h('div', { marginTop: 12, fontSize: 32, color: '#a0a0b0', ...clamp(1) }, `by ${d.creator}`),
      h(
        'div',
        {
          width: inner,
          marginTop: 'auto',
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: 30,
          color: '#a0a0b0',
        },
        h('div', { display: 'flex' }, d.spotNumber ? `Spot #${d.spotNumber}` : ''),
        h('div', { display: 'flex' }, `Order ${d.orderRef}`),
      ),
    ),
  );
}

/** The casting pass as a PNG (satori lays out, resvg rasterises). Missing glyphs are left out, never an error. */
export async function renderCastingPass(data: CastingPassData): Promise<Buffer> {
  const safe: CastingPassData = {
    ...data,
    project: passText(data.project, MAX_CHARS.project) || 'Untitled project',
    creator: passText(data.creator, MAX_CHARS.creator) || 'GuestRole creator',
    role: passText(data.role, MAX_CHARS.role) || 'Cast member',
  };
  const svg = await satori(card(safe) as never, {
    width: PASS_WIDTH,
    height: PASS_HEIGHT,
    fonts: loadFonts(),
  });
  return new Resvg(svg, { fitTo: { mode: 'width', value: PASS_WIDTH } }).render().asPng();
}
