import { cn } from '../cn';

export type IconSize = 14 | 16 | 18 | 22;

const SIZE: Record<IconSize, string> = {
  14: 'size-3.5 text-[14px]',
  16: 'size-4 text-[16px]',
  18: 'size-[18px] text-[18px]',
  22: 'size-[22px] text-[22px]',
};

export interface IconProps {
  /** Material Symbols name, e.g. "lock", "arrow_forward" (fonts.google.com/icons). */
  name: string;
  size?: IconSize;
  /** 400 for 14px inline icons, 600 (default) for 16px and up, as in Figma. */
  weight?: 400 | 600;
  /** Colour via a text-* token class; defaults to the surrounding text colour. */
  className?: string;
  /** Give a label only when the icon carries meaning on its own. */
  label?: string;
}

/** The only way to draw an icon. Every icon is a Material Symbols Outlined glyph. */
export function Icon({ name, size = 18, weight, className, label }: IconProps) {
  const fontWeight = weight ?? (size === 14 ? 400 : 600);
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn('icon-glyph inline-block shrink-0', SIZE[size], className)}
      style={{ fontWeight }}
    >
      {name}
    </span>
  );
}
