import { describe, expect, it } from 'vitest';
import { EMAIL_TEMPLATE_IDS, FAN_TEMPLATE_IDS, renderEmail } from './registry.js';
import { SAMPLE_DATA } from './samples.js';
import { formatMoney } from './format.js';

describe('email templates', () => {
  it.each(EMAIL_TEMPLATE_IDS)('%s renders', async (id) => {
    const email = await renderEmail(id, SAMPLE_DATA[id] as never);
    expect(email.subject).toBeTruthy();
    expect(email.html).toContain('<html');
    expect({ subject: email.subject, version: email.version, text: email.text }).toMatchSnapshot();
  });

  it('renders the casting-live variant of C-E06', async () => {
    const email = await renderEmail('C-E06', {
      kind: 'live',
      project: 'The Midnight Heist',
      castingUrl: 'https://guestrole.test/demo-creator',
      projectUrl: 'https://guestrole.test/studio/projects/p1',
    });
    expect(email.subject).toBe('The Midnight Heist is live');
    expect(email.text).toContain('https://guestrole.test/demo-creator');
  });

  it.each(FAN_TEMPLATE_IDS)('%s never asks a fan to log in or use an account', async (id) => {
    const email = await renderEmail(id, SAMPLE_DATA[id] as never);
    const words = `${email.subject}\n${email.text}`;
    expect(words).not.toMatch(/log ?in|sign ?in|account|dashboard|password/i);
  });

  it('C-E08 has a closing-soon variant', async () => {
    const email = await renderEmail('C-E08', {
      kind: 'closing',
      project: 'The Midnight Heist',
      closesAt: 'Fri 18 Dec, 18:00 UTC',
      spotsSold: 7,
      totalSpots: 10,
      projectUrl: 'https://guestrole.test/studio/projects/p1',
    });
    expect(email.subject).toBe('Casting for The Midnight Heist closes soon');
    expect(email.text).toContain('Fri 18 Dec, 18:00 UTC');
  });

  it('F04 for a mystery gift recipient never names the role', async () => {
    const email = await renderEmail('F04', { ...SAMPLE_DATA.F04, role: null });
    expect(email.text).not.toContain(SAMPLE_DATA.F04.role!);
    expect(email.text).toContain('The Midnight Heist');
  });

  it('formats money from cents', () => {
    expect(formatMoney(2500, 'usd')).toBe('$25.00');
    expect(formatMoney(999)).toBe('$9.99');
  });

  it.each(EMAIL_TEMPLATE_IDS)('%s tells the reader where to write (GR-33)', async (id) => {
    const email = await renderEmail(id, SAMPLE_DATA[id] as never, {
      supportEmail: 'help@guestrole.example',
    });
    expect(email.text).toContain('Questions? Write to help@guestrole.example');
    expect(email.html).toContain('href="mailto:help@guestrole.example"');
  });
});
