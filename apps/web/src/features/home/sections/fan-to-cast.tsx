import { Card, cn, Icon, Section, SectionIntro, Tag } from '@guestrole/ui';
import type { ReactNode } from 'react';
import fanPhoto from '../assets/fan-photo.jpg';
import fanRole from '../assets/fan-role.jpg';
import fanVideo from '../assets/fan-video.jpg';

function Step(props: {
  src: string;
  alt: string;
  title: string;
  text: string;
  arrow?: boolean;
  wide?: boolean;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <Card as="article" className={cn('flex flex-col gap-2 p-3 pb-4', props.className)}>
      <div
        className={cn(
          'overflow-hidden rounded-tile bg-surface-muted',
          props.wide ? 'aspect-[464/261]' : 'aspect-square',
        )}
      >
        <img src={props.src} alt={props.alt} className="size-full object-cover" />
      </div>
      <div className="flex items-center justify-between">
        <h3 className="text-subheading">{props.title}</h3>
        {props.arrow && <Icon name="arrow_forward" size={14} className="text-ink-muted" />}
      </div>
      <p className="text-small text-ink-muted">{props.text}</p>
      {props.children}
    </Card>
  );
}

export function FanToCast() {
  return (
    <Section tone="muted" className="flex flex-col gap-6">
      <SectionIntro
        title="From fan to cast member."
        lead="Give fans something they can't get anywhere else. A role in your next video."
      />
      <div className="grid items-start gap-4 sm:grid-cols-2 md:grid-cols-12">
        <Step
          src={fanPhoto}
          alt="A fan's front-facing casting photo"
          title="Your fan"
          text="Sends a photo and any required extras."
          arrow
          className="md:col-span-3"
        >
          <Tag className="mt-1">Front-Facing</Tag>
        </Step>
        <Step
          src={fanRole}
          alt="The same fan reimagined as a knight for an AI video"
          title="Your role"
          text="Cast them with your favourite AI tools."
          arrow
          className="md:col-span-3"
        />
        <Step
          src={fanVideo}
          alt="A finished AI video scene with the fan in the lead role"
          title="Your video"
          text="Give fan an unforgettable experience."
          wide
          className="sm:col-span-2 md:col-span-6"
        />
      </div>
    </Section>
  );
}
