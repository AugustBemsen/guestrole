import { ButtonLink, Card, Section, TextField } from '@guestrole/ui';
import { useState } from 'react';
import { COMMISSION_PERCENT, dollarsToCents, estimateEarnings, formatUsd } from '../earnings';
import { HOME_LINKS } from '../../../app/public/links';

const toInt = (text: string) => (/^\d{1,6}$/.test(text.trim()) ? Number(text.trim()) : 0);

export function EarningsCalculator() {
  // Form state is local to the widget (not server state, not shared UI state).
  const [roles, setRoles] = useState('10');
  const [spots, setSpots] = useState('2');
  const [price, setPrice] = useState('50');
  const estimate = estimateEarnings({
    roles: toInt(roles),
    spotsPerRole: toInt(spots),
    avgPriceCents: dollarsToCents(price),
  });

  return (
    <Section tone="muted" className="grid items-center gap-6 md:grid-cols-12">
      <div className="flex flex-col gap-3 md:col-span-5">
        <h2 className="text-title">What could you earn?</h2>
        <p className="text-body text-ink-muted">Try your prices and see what you could earn.</p>
        <div className="pt-1">
          <ButtonLink href={HOME_LINKS.signUp}>Start Casting for Free</ButtonLink>
        </div>
        <p className="text-label text-ink-muted">
          Estimate assumes all spots sell. Actual earnings depend on sales, fees, refunds and
          adjustments.
        </p>
      </div>

      <Card tone="outline" radius="panel" className="flex flex-col gap-5 p-6 md:col-span-7">
        <div className="grid grid-cols-3 gap-3">
          <TextField
            label="Roles"
            inputMode="numeric"
            value={roles}
            onChange={(e) => setRoles(e.target.value)}
          />
          <TextField
            label="Spots per role"
            inputMode="numeric"
            value={spots}
            onChange={(e) => setSpots(e.target.value)}
          />
          <TextField
            label="Avg. price ($)"
            inputMode="numeric"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </div>
        <Card tone="muted" className="flex flex-col gap-3 p-4" aria-live="polite">
          <p className="flex items-baseline justify-between gap-4">
            <span className="text-small text-ink-muted">Potential sales</span>
            <span className="text-heading" data-testid="potential-sales">
              {formatUsd(estimate.salesCents)}
            </span>
          </p>
          <p className="flex items-baseline justify-between gap-4 text-ink-muted">
            <span className="text-small">GuestRole commission ({COMMISSION_PERCENT}%)</span>
            <span className="text-body">-{formatUsd(estimate.commissionCents)}</span>
          </p>
          <hr className="border-line" />
          <p className="flex items-baseline justify-between gap-4">
            <span className="text-body font-medium">
              Estimated earnings before processing fees and adjustments
            </span>
            <span className="text-title" data-testid="estimated-earnings">
              {formatUsd(estimate.earningsCents)}
            </span>
          </p>
        </Card>
      </Card>
    </Section>
  );
}
