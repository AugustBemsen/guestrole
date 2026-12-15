import { Container, Icon, Logo, cn } from '@guestrole/ui';
import type { ReactNode } from 'react';
import { HOME_LINKS, LEGAL_LINKS } from './links';

const FOOTER_LINKS = [...LEGAL_LINKS, { href: HOME_LINKS.support, label: 'Contact Support' }];

/**
 * The quiet shell of the legal and support pages (W05 to W08): logo and "Back to
 * Home" above, logo and the policy links below. `current` marks the footer link
 * of the page being shown.
 */
export function PlainPage({ current, children }: { current?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-line bg-surface">
        <Container className="flex items-center justify-between py-3">
          <a href="/" aria-label="GuestRole home">
            <Logo />
          </a>
          <a href="/" className="flex items-center gap-1 text-label text-ink-muted hover:text-ink">
            <Icon name="arrow_back" size={14} />
            Back to Home
          </a>
        </Container>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-line bg-surface">
        <Container className="flex flex-col gap-4 py-6 md:flex-row md:items-center md:justify-between">
          <Logo />
          <nav aria-label="Legal and support" className="flex flex-wrap gap-x-4 gap-y-2">
            {FOOTER_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                aria-current={link.href === current ? 'page' : undefined}
                className={cn(
                  'text-small hover:text-ink',
                  link.href === current ? 'text-ink' : 'text-ink-muted',
                )}
              >
                {link.label}
              </a>
            ))}
          </nav>
        </Container>
      </footer>
    </div>
  );
}
