import { Container, Logo } from '@guestrole/ui';
import { HOME_LINKS, LEGAL_LINKS } from './links';

const COLUMNS = [
  {
    title: 'Product',
    links: [
      { href: HOME_LINKS.howItWorks, label: 'How It Works' },
      { href: HOME_LINKS.pricing, label: 'Pricing' },
      { href: HOME_LINKS.signUp, label: 'Start Casting' },
      { href: HOME_LINKS.logIn, label: 'Log In' },
    ],
  },
  {
    title: 'Support',
    links: [
      { href: HOME_LINKS.support, label: 'Contact Support' },
      { href: HOME_LINKS.findCasting, label: 'Find Your Casting' },
    ],
  },
  { title: 'Legal', links: LEGAL_LINKS },
];

export function SiteFooter() {
  return (
    <footer className="border-t border-line bg-surface">
      <Container className="grid grid-cols-2 gap-5 py-6 md:grid-cols-4">
        <div className="col-span-2 flex flex-col gap-1 md:col-span-1">
          <Logo />
          <p className="text-small text-ink-muted">Don&apos;t just watch it. Be in it.</p>
        </div>
        {COLUMNS.map((column) => (
          <nav key={column.title} aria-label={column.title} className="flex flex-col gap-1">
            <h2 className="text-label">{column.title}</h2>
            {column.links.map((link) => (
              <a
                key={link.label}
                href={link.href}
                className="text-small text-ink-muted hover:text-ink"
              >
                {link.label}
              </a>
            ))}
          </nav>
        ))}
      </Container>
    </footer>
  );
}
