import type { ReactNode } from 'react';
import { cn } from '../cn';

export type SectionTone = 'surface' | 'muted' | 'inverse';

export interface SectionProps {
  id?: string;
  /** Bands alternate surface / muted; inverse is the dark band. */
  tone?: SectionTone;
  /** Layout classes for the inner 1024px column (grid, gap…). */
  className?: string;
  children: ReactNode;
  /** Accessible name when the band has no heading. */
  'aria-label'?: string;
}

const TONE: Record<SectionTone, string> = {
  surface: 'bg-surface border-b border-line',
  muted: 'bg-surface-muted border-b border-line',
  inverse: 'bg-surface-inverse text-surface',
};

/** A full-width page band with the standard content column (max 1024px, 16px gutters, 48px vertical). */
export function Section({ id, tone = 'surface', className, children, ...rest }: SectionProps) {
  return (
    <section id={id} aria-label={rest['aria-label']} className={cn(TONE[tone], 'scroll-mt-14')}>
      <Container className={cn('py-12', className)}>{children}</Container>
    </section>
  );
}

/** The page content column on its own (headers, footers). */
export function Container({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('mx-auto w-full max-w-page px-4', className)}>{children}</div>;
}

export interface SectionIntroProps {
  title: ReactNode;
  lead?: ReactNode;
  /** h1 for the first band of a page, h2 otherwise. */
  level?: 1 | 2;
  /** On an inverse band. */
  inverse?: boolean;
  className?: string;
}

/** Section heading (title style) with an optional one-line lead. */
export function SectionIntro({
  title,
  lead,
  level = 2,
  inverse = false,
  className,
}: SectionIntroProps) {
  const Heading = level === 1 ? 'h1' : 'h2';
  return (
    <div className={cn('flex max-w-intro flex-col gap-2', className)}>
      <Heading className={cn('text-title', inverse ? 'text-surface' : 'text-ink')}>{title}</Heading>
      {lead && (
        <p className={cn('text-body', inverse ? 'text-surface/75' : 'text-ink-muted')}>{lead}</p>
      )}
    </div>
  );
}
