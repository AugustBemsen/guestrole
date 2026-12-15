import { ButtonLink, Card, CheckList, Section } from '@guestrole/ui';
import { COMMISSION_PERCENT, estimateEarnings, formatUsd } from '../earnings';
import { HOME_LINKS } from '../../../app/public/links';

// "Role sale: $100" worked example, computed so it follows the commission config.
const EXAMPLE = estimateEarnings({ roles: 1, spotsPerRole: 1, avgPriceCents: 10_000 });

export function Pricing() {
  return (
    <Section id="pricing" className="grid items-center gap-6 md:grid-cols-12">
      <div className="flex flex-col gap-3 md:col-span-6">
        <h2 className="text-title">You keep {100 - COMMISSION_PERCENT}%.</h2>
        <p className="flex items-baseline gap-3">
          <span className="text-title">{COMMISSION_PERCENT}%</span>
          <span className="text-body text-ink-muted">Commission on only roles sold.</span>
        </p>
        <p className="text-body text-ink-muted">No setup fees. No subscriptions.</p>
        <Card tone="muted" className="flex flex-col gap-1 p-4">
          <p className="text-small">Role sale: {formatUsd(EXAMPLE.salesCents)}.</p>
          <p className="text-small text-ink-muted">
            GuestRole commission: {formatUsd(EXAMPLE.commissionCents)}.
          </p>
          <p className="text-subheading">
            You earn {formatUsd(EXAMPLE.earningsCents)} before processing fees and adjustments.
          </p>
        </Card>
        <p className="text-label text-ink-muted">Stripe fees are deducted separately.</p>
      </div>
      <Card tone="muted" radius="panel" className="flex flex-col gap-4 p-5 md:col-span-6">
        <CheckList
          className="text-body"
          items={[
            'Your own casting page and link',
            'Payments and spot tracking',
            'Casting materials and downloads',
            'Private Cast Updates and personal updates',
            'Mystery gifts and release emails',
          ]}
        />
        <ButtonLink href={HOME_LINKS.signUp} block>
          Start Casting for Free
        </ButtonLink>
      </Card>
    </Section>
  );
}
