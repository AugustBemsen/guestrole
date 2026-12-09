import { createRootRoute, createRoute, createRouter, Link, Outlet } from '@tanstack/react-router';
import { CreatorsPage } from '../features/creators/creators-page';
import { ApiStatus } from './api-status';

const rootRoute = createRootRoute({
  component: () => (
    <div className="mx-auto max-w-3xl p-6">
      <header className="mb-8 flex items-center justify-between">
        <Link to="/" className="text-2xl font-bold">
          GuestRole
        </Link>
        <ApiStatus />
      </header>
      <Outlet />
    </div>
  ),
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: CreatorsPage,
});

export const router = createRouter({ routeTree: rootRoute.addChildren([indexRoute]) });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
