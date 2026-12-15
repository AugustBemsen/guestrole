import type { ReactNode } from 'react';
import { cn } from '../cn';
import { Icon } from './icon';

export type CheckListMark = 'check_circle' | 'check' | 'close';

export interface CheckListProps {
  items: ReactNode[];
  /** check_circle (default), check (on dark), close (a downside, red). */
  mark?: CheckListMark;
  /** Text and icon classes, e.g. "text-body text-ink". */
  className?: string;
}

/** A list with a 14px icon before each item (pricing features, pros and cons). */
export function CheckList({ items, mark = 'check_circle', className }: CheckListProps) {
  return (
    <ul className={cn('flex flex-col gap-2', className)}>
      {items.map((item, i) => (
        <li key={i} className="flex items-center gap-2">
          <Icon name={mark} size={14} className={mark === 'close' ? 'text-danger' : undefined} />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}
