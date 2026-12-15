import { cn } from '@guestrole/ui';

/** A square role portrait with the name and price on a dark strip (hero collage). */
export function RoleImage({
  src,
  alt,
  name,
  price,
  compact = false,
  className,
}: {
  src: string;
  alt: string;
  name: string;
  price: string;
  compact?: boolean;
  className?: string;
}) {
  return (
    <figure
      className={cn(
        'relative aspect-square overflow-hidden rounded-card bg-surface-muted',
        className,
      )}
    >
      <img src={src} alt={alt} className="size-full object-cover" />
      <figcaption
        className={cn(
          'absolute inset-x-0 bottom-0 flex items-center justify-between bg-surface-black/75 text-surface',
          compact ? 'px-2 py-1 text-micro' : 'px-3 py-2 text-label',
        )}
      >
        <span>{name}</span>
        <span>{price}</span>
      </figcaption>
    </figure>
  );
}
