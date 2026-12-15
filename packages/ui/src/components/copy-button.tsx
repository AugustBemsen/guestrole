import { useEffect, useState } from 'react';
import { cn } from '../cn';
import { Icon } from './icon';

export interface CopyButtonProps {
  /** The text put on the clipboard. */
  value: string;
  /** Visible label, "Copy" by default. */
  label?: string;
  /** Screen reader name, e.g. "Copy support email". Defaults to the label. */
  'aria-label'?: string;
  className?: string;
}

/** Small outlined pill that copies `value` and says "Copied" for two seconds (legal pages, support). */
export function CopyButton({ value, label = 'Copy', className, ...rest }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // Clipboard blocked (permissions, insecure origin): the text stays visible to select.
    }
  }

  return (
    <button
      type="button"
      onClick={() => void copy()}
      aria-label={rest['aria-label']}
      className={cn(
        'inline-flex w-fit shrink-0 items-center gap-1 rounded-full border border-line bg-surface px-2 py-1',
        'text-micro text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink',
        className,
      )}
    >
      <Icon name={copied ? 'check' : 'content_copy'} size={14} />
      <span aria-live="polite">{copied ? 'Copied' : label}</span>
    </button>
  );
}
