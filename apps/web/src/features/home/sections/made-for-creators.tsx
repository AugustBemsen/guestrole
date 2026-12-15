import { Card, Section, SectionIntro } from '@guestrole/ui';
import beyondTheStars from '../assets/frame-beyond-the-stars.jpg';
import dinnerWithLuna from '../assets/frame-dinner-with-luna.jpg';
import electricDreams from '../assets/frame-electric-dreams.jpg';
import jobInterview from '../assets/frame-job-interview.jpg';

const PROMISES = [
  'Your fans. Your cast.',
  'Your roles. Your earnings.',
  'Your creativity stays yours.',
];
const FRAMES = [
  { src: dinnerWithLuna, alt: 'Frame from Dinner with Luna, an AI series' },
  { src: jobInterview, alt: 'Frame from The Worst Job Interview, an AI comedy sketch' },
  { src: electricDreams, alt: 'Frame from Electric Dreams, an AI music video' },
  { src: beyondTheStars, alt: 'Frame from Beyond the Stars, an AI short film' },
];

export function MadeForCreators() {
  return (
    <Section tone="muted" className="flex flex-col gap-6">
      <SectionIntro
        title="Made for AI video creators."
        lead="Films, series, music videos, animation, comedy and more. Sell roles in the videos you already love making."
      />
      <ul className="grid gap-4 md:grid-cols-3">
        {PROMISES.map((text) => (
          <Card as="li" key={text} className="px-4 py-4 text-subheading">
            {text}
          </Card>
        ))}
      </ul>
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {FRAMES.map((frame) => (
          <li key={frame.src} className="aspect-video overflow-hidden rounded-tile bg-surface">
            <img src={frame.src} alt={frame.alt} className="size-full object-cover" />
          </li>
        ))}
      </ul>
    </Section>
  );
}
