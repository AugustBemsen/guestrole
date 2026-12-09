import { describe, expect, it } from 'vitest';
import { EMAIL_TEMPLATE_IDS, renderEmail } from './registry.js';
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

  it('formats money from cents', () => {
    expect(formatMoney(2500, 'usd')).toBe('$25.00');
    expect(formatMoney(999)).toBe('$9.99');
  });
});
