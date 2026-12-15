import { useId, type ComponentProps } from 'react';
import { cn } from '../cn';

export interface TextFieldProps extends Omit<ComponentProps<'input'>, 'id'> {
  label: string;
  /** Shown under the input; turns red when `error` is set. */
  hint?: string;
  error?: string;
}

/** Labelled input on a muted fill (the calculator inputs in Figma). */
export function TextField({ label, hint, error, className, ...props }: TextFieldProps) {
  const id = useId();
  const noteId = `${id}-note`;
  const note = error ?? hint;
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <label htmlFor={id} className="text-label text-ink-muted">
        {label}
      </label>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={note ? noteId : undefined}
        {...props}
        className={cn(
          'w-full min-w-0 rounded-control bg-surface-muted px-3 py-2 text-subheading text-ink outline-none',
          'focus-visible:ring-2 focus-visible:ring-ink',
          error && 'ring-2 ring-danger',
        )}
      />
      {note && (
        <p id={noteId} className={cn('text-label', error ? 'text-danger' : 'text-ink-muted')}>
          {note}
        </p>
      )}
    </div>
  );
}
