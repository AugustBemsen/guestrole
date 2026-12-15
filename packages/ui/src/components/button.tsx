import type { ComponentProps } from 'react';
import { cn } from '../cn';

export type ButtonVariant = 'primary' | 'secondary' | 'outline';
export type ButtonSize = 'md' | 'sm';

interface StyleProps {
  /** primary: ink fill. secondary: white fill, for dark backgrounds. outline: white with a border. */
  variant?: ButtonVariant;
  /** md: main calls to action. sm: header and compact rows. */
  size?: ButtonSize;
  /** Stretch to the container width. */
  block?: boolean;
}

const VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-ink text-surface hover:bg-surface-black',
  secondary: 'bg-surface text-ink hover:bg-surface-muted',
  outline: 'border border-line bg-surface text-ink hover:bg-surface-muted',
};

const SIZE: Record<ButtonSize, string> = {
  md: 'px-5 py-3 text-body font-medium',
  sm: 'px-5 py-2 text-label',
};

export function buttonClasses({ variant = 'primary', size = 'md', block = false }: StyleProps) {
  return cn(
    'inline-flex items-center justify-center gap-2 rounded-full whitespace-nowrap transition-colors',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink',
    'disabled:pointer-events-none disabled:opacity-50',
    VARIANT[variant],
    SIZE[size],
    block && 'w-full',
  );
}

/** A pill button that does something on the page. */
export function Button({
  variant,
  size,
  block,
  className,
  type = 'button',
  ...props
}: ComponentProps<'button'> & StyleProps) {
  return (
    <button
      type={type}
      {...props}
      className={cn(buttonClasses({ variant, size, block }), className)}
    />
  );
}

/** A pill-shaped link that navigates (styled like Button). */
export function ButtonLink({
  variant,
  size,
  block,
  className,
  ...props
}: ComponentProps<'a'> & StyleProps) {
  return <a {...props} className={cn(buttonClasses({ variant, size, block }), className)} />;
}
