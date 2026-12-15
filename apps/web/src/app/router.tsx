import { LEGAL_DOCUMENTS, type LegalDocumentSlug } from '@guestrole/shared';
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  notFound,
  Outlet,
} from '@tanstack/react-router';
import { CreatorsPage } from '../features/creators/creators-page';
import { ComingSoonPage } from '../features/coming-soon/coming-soon-page';
import { HomePage } from '../features/home/home-page';
import { LegalPage } from '../features/legal/legal-page';
import { ApiStatus } from './api-status';
import { RequireCreator } from './auth/require-creator';
import { PublicPage } from './public/public-page';

const rootRoute = createRootRoute({ component: Outlet });

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: HomePage,
});

// The scaffold's API demo page, kept as a dev check that web <-> API works.
const creatorsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/creators',
  component: () => (
    <div className="mx-auto max-w-3xl p-6">
      <header className="mb-8 flex items-center justify-between">
        <Link to="/" className="text-2xl font-bold">
          GuestRole
        </Link>
        <ApiStatus />
      </header>
      <CreatorsPage />
    </div>
  ),
});

const LEGAL_SLUGS: readonly string[] = LEGAL_DOCUMENTS.map((d) => d.slug);

/** W05 to W08. Unknown slugs are a 404. */
const legalRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/legal/$slug',
  beforeLoad: ({ params }) => {
    if (!LEGAL_SLUGS.includes(params.slug)) throw notFound();
  },
  component: function LegalRoute() {
    const { slug } = legalRoute.useParams();
    return <LegalPage key={slug} slug={slug as LegalDocumentSlug} />;
  },
});

// Placeholder until the auth module: RequireCreator already sends signed-out
// creators here with `next`, which the login form will honour via safeNextPath.
const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  validateSearch: (search: Record<string, unknown>): { next?: string } => ({
    next: typeof search.next === 'string' ? search.next : undefined,
  }),
  component: () => (
    <PublicPage>
      <ComingSoonPage title="Log in" backHref="/" backLabel="Back to home" />
    </PublicPage>
  ),
});

/** Every /dashboard page needs a signed-in creator. The studio layout lands here (module 3). */
const dashboardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/dashboard',
  component: () => <RequireCreator>{() => <Outlet />}</RequireCreator>,
});

const dashboardHomeRoute = createRoute({
  getParentRoute: () => dashboardRoute,
  path: '/',
  component: () => <ComingSoonPage title="Dashboard" backHref="/" backLabel="Back to home" />,
});

// Screens outside this sprint's scope show a shared coming soon page.
const dashboardRestRoute = createRoute({
  getParentRoute: () => dashboardRoute,
  path: '$',
  component: () => <ComingSoonPage title="Coming soon" />,
});

export const router = createRouter({
  routeTree: rootRoute.addChildren([
    indexRoute,
    legalRoute,
    loginRoute,
    dashboardRoute.addChildren([dashboardHomeRoute, dashboardRestRoute]),
    creatorsRoute,
  ]),
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
