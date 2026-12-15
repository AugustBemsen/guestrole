import { cn } from '../cn';
import logoMark from '../assets/logo-mark.svg';
import logoWord from '../assets/logo-word.svg';

/** The GuestRole mark + wordmark, 20px tall. Never redraw or recolour it. */
export function Logo({ markOnly = false, className }: { markOnly?: boolean; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <img
        src={logoMark}
        alt={markOnly ? 'GuestRole' : ''}
        width={22}
        height={20}
        className="h-5 w-[21.84px]"
      />
      {!markOnly && (
        <img src={logoWord} alt="GuestRole" width={86} height={14} className="h-3.5 w-[85.67px]" />
      )}
    </span>
  );
}
