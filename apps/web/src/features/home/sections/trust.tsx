import { Card, Icon, Section, SectionIntro } from '@guestrole/ui';

const POINTS = [
  {
    icon: 'lock',
    title: 'Secure payments',
    text: 'Secure checkout and payment onboarding with Stripe.',
    note: 'Powered by Stripe',
  },
  {
    icon: 'verified_user',
    title: 'Private cast materials',
    text: 'Photos and recordings stay with authorised parties.',
  },
  {
    icon: 'assignment_turned_in',
    title: 'Informed consent',
    text: 'Collect participation, likeness and voice consent before use.',
  },
  {
    icon: 'support_agent',
    title: 'Here to help',
    text: 'Help with access, payments, disputes and eligible refunds.',
  },
];

export function Trust() {
  return (
    <Section tone="muted" className="flex flex-col gap-6">
      <SectionIntro
        title="Create with confidence."
        lead="Give fans a secure way to buy roles and share materials."
      />
      <ul className="grid gap-4 md:grid-cols-2">
        {POINTS.map((point) => (
          <Card as="li" key={point.title} className="flex flex-col gap-1 p-4">
            <Icon name={point.icon} />
            <h3 className="text-subheading">{point.title}</h3>
            <p className="text-small text-ink-muted">{point.text}</p>
            {point.note && <p className="pt-1 text-micro">{point.note}</p>}
          </Card>
        ))}
      </ul>
    </Section>
  );
}
