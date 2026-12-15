import { ButtonLink, Card, Icon } from '@guestrole/ui';

export interface ComingSoonPageProps {
  /** What the page will be, e.g. "Projects". */
  title: string;
  /** Where the back button goes. */
  backHref?: string;
  backLabel?: string;
}

/** Placeholder for screens that are not built yet. */
export function ComingSoonPage({
  title,
  backHref = '/dashboard',
  backLabel = 'Back to dashboard',
}: ComingSoonPageProps) {
  return (
    <div className="flex justify-center px-4 py-12">
      <Card tone="outline" className="flex max-w-intro flex-col items-center gap-3 p-5 text-center">
        <Icon name="construction" size={22} className="text-ink-muted" />
        <h1 className="text-title text-ink">{title}</h1>
        <p className="text-body text-ink-muted">This page is coming soon.</p>
        <ButtonLink href={backHref} variant="outline" size="sm">
          {backLabel}
        </ButtonLink>
      </Card>
    </div>
  );
}
