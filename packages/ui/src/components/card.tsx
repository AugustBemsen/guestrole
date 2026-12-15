import type { HTMLAttributes } from 'react';
import { cn } from '../cn';

export type CardTone = 'surface' | 'muted' | 'outline' | 'inverse' | 'black';

const TONE: Record<CardTone, string> = {
  surface: 'bg-surface text-ink',
  muted: 'bg-surface-muted text-ink',
  outline: 'border border-line bg-surface text-ink',
  inverse: 'bg-surface-inverse text-surface',
  black: 'bg-surface-black text-surface',
};

export interface CardProps extends HTMLAttributes<HTMLElement> {
  /** Pick the tone that contrasts with the band the card sits on (muted on white, surface on muted). */
  tone?: CardTone;
  /** card: 12px radius (default). panel: 16px for large panels. control: 10px for rows inside cards. */
  radius?: 'card' | 'panel' | 'control';
  /** Render as another block element, e.g. "article" or "li". */
  as?: 'div' | 'article' | 'li' | 'section' | 'figure' | 'nav';
}

const RADIUS = { card: 'rounded-card', panel: 'rounded-panel', control: 'rounded-control' };

/** A rounded surface. Padding is the caller's: p-3, p-4 or p-5 by the design. */
export function Card({
  tone = 'surface',
  radius = 'card',
  as: Tag = 'div',
  className,
  ...props
}: CardProps) {
  return <Tag {...props} className={cn(TONE[tone], RADIUS[radius], className)} />;
}
