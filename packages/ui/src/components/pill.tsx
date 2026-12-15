import type { ReactNode } from 'react';
import { cn } from '../cn';

export interface PillProps {
  /** neutral: muted fill. inverse: ink fill. */
  tone?: 'neutral' | 'inverse';
  /** sm: 12px label text. xs: 11px micro text. */
  size?: 'sm' | 'xs';
  children: ReactNode;
  className?: string;
}

/** A static rounded label ("Send Request", "$150", "Watch Video" in previews). Not clickable: use Button for actions. */
export function Pill({ tone = 'neutral', size = 'sm', children, className }: PillProps) {
  return (
    <span
      className={cn(
        'inline-flex w-fit shrink-0 items-center gap-1 rounded-full whitespace-nowrap',
        size === 'sm' ? 'px-3 py-1 text-label' : 'px-2 py-1 text-micro',
        tone === 'inverse' ? 'bg-ink text-surface' : 'bg-surface-muted text-ink',
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Green status ("Ready", "Submitted", "Photo received"). */
export function StatusBadge({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex w-fit shrink-0 rounded-tile bg-success-container px-2 py-1 text-micro text-on-success-container',
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Small grey tag for a material or attribute ("Front-Facing"). */
export function Tag({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex w-fit shrink-0 rounded-control bg-surface-muted px-1 text-micro text-ink-muted',
        className,
      )}
    >
      {children}
    </span>
  );
}
