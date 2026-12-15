import { Card, Icon, Pill, Section } from '@guestrole/ui';
import electricDreams from '../assets/frame-electric-dreams.jpg';

const STEPS = ['Pick a role.', 'Share the surprise.', 'Let them discover their role on screen.'];

export function MysteryGifting() {
  return (
    <Section className="grid items-center gap-6 md:grid-cols-12">
      <div className="flex flex-col gap-3 md:col-span-6">
        <h2 className="text-title">The gift with a plot twist.</h2>
        <p className="text-body text-ink-muted">
          Fans can gift roles, too. More happy fans. More ways to earn.
        </p>
        <ol className="flex flex-col gap-2 pt-1">
          {STEPS.map((step, i) => (
            <li key={step} className="flex items-center gap-2 text-body">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-muted text-label">
                {i + 1}
              </span>
              {step}
            </li>
          ))}
        </ol>
        <p className="text-small text-ink-muted">
          We handle gift claims, consent and casting materials. Recipients submit their own
          materials. The role stays a surprise until release, subject to informed consent.
        </p>
      </div>
      <Card tone="muted" radius="panel" className="flex flex-col gap-3 p-5 md:col-span-6">
        <div className="relative aspect-video overflow-hidden rounded-card bg-surface">
          <img src={electricDreams} alt="" className="size-full object-cover" />
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-surface-black/55 p-4 text-center text-surface">
            <Icon name="card_giftcard" size={22} />
            <p className="text-heading">Your mystery role</p>
            <p className="text-small text-surface/80">The reveal: release day</p>
          </div>
        </div>
        <Card radius="control" className="flex items-center justify-between gap-3 p-3">
          <div>
            <p className="text-subheading">Mystery Role</p>
            <p className="text-small text-ink-muted">Claimed with consent &amp; photo.</p>
          </div>
          <Pill tone="inverse">Claim Gift</Pill>
        </Card>
      </Card>
    </Section>
  );
}
