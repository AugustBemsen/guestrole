import { Card, CheckList, Section, SectionIntro } from '@guestrole/ui';

export function LessAdmin() {
  return (
    <Section tone="muted" className="flex flex-col gap-6">
      <SectionIntro
        title="More creating. Less admin."
        lead="Payments, photos, recordings, emails. All in one place."
      />
      <div className="grid gap-4 md:grid-cols-2">
        <Card tone="outline" radius="panel" className="flex flex-col gap-3 p-5">
          <h3 className="text-label text-ink-muted uppercase">Doing it alone</h3>
          <CheckList
            mark="close"
            className="text-small text-ink-muted"
            items={[
              'Payment links and spreadsheets',
              'Missing photos and endless emails',
              'Files buried in DMs',
              'Legal consent headache',
            ]}
          />
        </Card>
        <Card tone="inverse" radius="panel" className="flex flex-col gap-3 p-5">
          <h3 className="text-label text-surface/70 uppercase">With GuestRole</h3>
          <CheckList
            mark="check"
            className="text-small text-surface"
            items={[
              'One page. Payments and spot tracking.',
              'Organised photos and replacement requests',
              'Private updates and release emails',
              'Gifts, payouts and support',
            ]}
          />
        </Card>
      </div>
      <p className="text-subheading">More time for your next video.</p>
    </Section>
  );
}
