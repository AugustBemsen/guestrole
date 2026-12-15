import { Card, Icon, Pill, Section, SectionIntro } from '@guestrole/ui';

const PERKS = [
  { icon: 'person_play', title: 'Their screen debut', text: 'A role in your next video.' },
  {
    icon: 'mark_email_unread',
    title: 'Behind the scenes',
    text: 'Private updates straight from you.',
  },
  {
    icon: 'auto_awesome',
    title: 'A personal touch',
    text: 'Send personal previews and clips. Optional unless promised with the role.',
  },
  {
    icon: 'live_tv',
    title: 'The big premiere',
    text: 'They watch the video. They spot themselves.',
    premiere: true,
  },
];

export function FansLoveIt() {
  return (
    <Section tone="inverse" className="flex flex-col gap-6">
      <SectionIntro
        inverse
        title="Give your fans the best seat in the house. On screen."
        lead="Make your biggest fans part of the action."
      />
      <ul className="grid gap-4 md:grid-cols-2">
        {PERKS.map((perk) => (
          <Card
            as="li"
            tone="black"
            key={perk.title}
            className="flex min-h-[85px] flex-col gap-3 p-4"
          >
            <h3 className="flex items-center gap-2 text-subheading">
              <Icon name={perk.icon} />
              {perk.title}
            </h3>
            <p className="text-small text-surface/75">{perk.text}</p>
            {perk.premiere && (
              <Card radius="control" className="flex items-center justify-between px-3 py-2">
                <span className="text-label">Your video is live</span>
                <Pill tone="inverse" size="xs" className="px-3">
                  Watch Video
                </Pill>
              </Card>
            )}
          </Card>
        ))}
      </ul>
      <p className="text-heading text-surface">Don&apos;t just watch it. Be in it.</p>
    </Section>
  );
}
