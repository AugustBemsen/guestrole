import { createRootRoute, createRoute, createRouter, Link, Outlet } from '@tanstack/react-router';
import { CreatorsPage } from '../features/creators/creators-page';
import { HomePage } from '../features/home/home-page';
import { ApiStatus } from './api-status';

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

export const router = createRouter({
  routeTree: rootRoute.addChildren([indexRoute, creatorsRoute]),
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
