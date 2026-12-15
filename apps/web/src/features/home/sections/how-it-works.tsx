import { ButtonLink, Card, Icon, Pill, Section, SectionIntro, StatusBadge } from '@guestrole/ui';
import type { ReactNode } from 'react';
import { HOME_LINKS } from '../../../app/public/links';

const STEPS: Array<{
  icon: string;
  title: string;
  text: string;
  preview: ReactNode;
  end: ReactNode;
}> = [
  {
    icon: 'movie_edit',
    title: 'Create your project',
    text: 'Add your video details and artwork.',
    preview: 'Project Title & Artwork',
    end: <span className="text-micro text-ink-muted">March 2027</span>,
  },
  {
    icon: 'theater_comedy',
    title: 'Create your roles',
    text: 'Set roles, prices and spots.',
    preview: 'Featured Guest · 1 Spot',
    end: (
      <Pill tone="inverse" size="xs">
        $150
      </Pill>
    ),
  },
  {
    icon: 'confirmation_number',
    title: 'Share your link',
    text: 'Put your casting call in front of your fans.',
    preview: 'guestrole.com/neongraveyard',
    end: <Icon name="link" size={14} className="text-ink-muted" />,
  },
  {
    icon: 'photo_camera',
    title: 'Meet your cast',
    text: 'Fans buy roles and send their required materials.',
    preview: 'Front-Facing Photo',
    end: <StatusBadge>Ready</StatusBadge>,
  },
  {
    icon: 'videocam',
    title: 'Bring them to life',
    text: 'Make your video. Keep your cast in the loop.',
    preview: 'Private Cast Update',
    end: <Icon name="mail" size={14} className="text-ink-muted" />,
  },
  {
    icon: 'theaters',
    title: 'Release & get paid',
    text: 'Release your video. Get paid after fulfilment and review, when eligible.',
    preview: 'Video Released',
    end: <span className="text-label">$900</span>,
  },
];

export function HowItWorks() {
  return (
    <Section id="how-it-works" className="flex flex-col gap-6">
      <SectionIntro
        title="Six steps. One casting call."
        lead="You make the video. We make casting simple."
      />
      <ol className="grid gap-4 sm:grid-cols-2 md:grid-cols-3">
        {STEPS.map((step, i) => (
          <Card
            as="li"
            tone="muted"
            key={step.title}
            className="flex flex-col justify-between gap-4 p-4"
          >
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-micro text-ink-muted uppercase">Step {i + 1}</span>
                <Icon name={step.icon} />
              </div>
              <h3 className="text-subheading">{step.title}</h3>
              <p className="text-small text-ink-muted">{step.text}</p>
            </div>
            <Card
              tone="outline"
              radius="control"
              className="flex min-h-[38px] items-center justify-between gap-2 px-[9px] py-2"
            >
              <span className="truncate text-label">{step.preview}</span>
              {step.end}
            </Card>
          </Card>
        ))}
      </ol>
      <div>
        <ButtonLink href={HOME_LINKS.signUp}>Create Your First Project</ButtonLink>
      </div>
    </Section>
  );
}
