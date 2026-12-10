import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { PASS_HEIGHT, PASS_WIDTH, passText, renderCastingPass } from './casting-pass.render';

describe('passText', () => {
  it.each<[string | null | undefined, number, string]>([
    [null, 10, ''],
    [undefined, 10, ''],
    ['  Night   Porter  ', 40, 'Night Porter'],
    ['Line\nbreak\ttab\u0000nul', 40, 'Line break tab nul'],
    ['bidi \u202eevil\u202c zero\u200bwidth', 40, 'bidi evil zero width'],
    ['Ada 😀 日本語 مرحبا', 40, 'Ada'],
    ['Zoë Ñúñez Łukasz Đorđe Привет Ελένη Việt', 80, 'Zoë Ñúñez Łukasz Đorđe Привет Ελένη Việt'],
    ['abcdefghij', 5, 'abcd…'],
    ['abc', 3, 'abc'],
  ])('%j (max %i) -> %j', (input, max, expected) => expect(passText(input, max)).toBe(expected));

  it('never splits a character when cutting', () => {
    const out = passText('é'.repeat(10), 4);
    expect(Array.from(out)).toEqual(['é', 'é', 'é', '…']);
  });
});

describe('renderCastingPass', () => {
  it('renders a PNG of the pass size, with fallbacks for empty fields', async () => {
    const png = await renderCastingPass({
      project: '',
      creator: '日本語',
      role: '😀',
      spotNumber: null,
      orderRef: 'AB12CD34',
      artwork: null,
    });
    const meta = await sharp(png).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['png', PASS_WIDTH, PASS_HEIGHT]);
  });
});
