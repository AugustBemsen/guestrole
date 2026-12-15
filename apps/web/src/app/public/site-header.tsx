import { ButtonLink, Container, Logo } from '@guestrole/ui';
import { HOME_LINKS } from './links';

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-10 bg-surface/95 backdrop-blur">
      <Container className="flex items-center justify-between py-3">
        <a href="/" aria-label="GuestRole home">
          <Logo />
        </a>
        <nav aria-label="Primary" className="flex items-center gap-5">
          <a
            href={HOME_LINKS.howItWorks}
            className="hidden text-body font-medium text-ink-muted hover:text-ink sm:inline"
          >
            How It Works
          </a>
          <a
            href={HOME_LINKS.pricing}
            className="hidden text-body font-medium text-ink-muted hover:text-ink sm:inline"
          >
            Pricing
          </a>
          <a href={HOME_LINKS.logIn} className="text-label text-ink-muted hover:text-ink">
            Log In
          </a>
          <ButtonLink href={HOME_LINKS.signUp} size="sm">
            Start Casting
          </ButtonLink>
        </nav>
      </Container>
    </header>
  );
}
