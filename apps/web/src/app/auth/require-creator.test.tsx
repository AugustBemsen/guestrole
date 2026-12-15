import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { router as appRouter } from '../router';

const API = `${window.location.origin}/api`;
const hits: string[] = [];
let signedIn = false;

const user = {
  id: 'u1',
  email: 'creator@example.com',
  emailVerified: true,
  creator: { id: 'c1', slug: 'neo', displayName: 'Neo', stripeReady: false },
};

const server = setupServer(
  http.get(`${API}/auth/me`, () => {
    hits.push('GET /auth/me');
    return signedIn
      ? HttpResponse.json(user)
      : HttpResponse.json({ message: 'Unauthorized' }, { status: 401 });
  }),
  http.post(`${API}/auth/refresh`, () => {
    hits.push('POST /auth/refresh');
    return HttpResponse.json({ message: 'Unauthorized' }, { status: 401 });
  }),
);

function renderAt(path: string) {
  const router = createRouter({
    routeTree: appRouter.routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  hits.length = 0;
  signedIn = false;
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => server.close());

describe('dashboard guard', () => {
  it('tries one session refresh, then sends a signed-out visitor to login with next', async () => {
    const router = renderAt('/dashboard/projects?tab=live');
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.search).toEqual({ next: '/dashboard/projects?tab=live' });
    expect(hits).toEqual(['GET /auth/me', 'POST /auth/refresh']);
  });

  it('shows the dashboard to a signed-in creator', async () => {
    signedIn = true;
    renderAt('/dashboard');
    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeTruthy();
  });

  it('shows coming soon for dashboard screens not built yet', async () => {
    signedIn = true;
    renderAt('/dashboard/projects');
    expect(await screen.findByRole('heading', { level: 1, name: 'Coming soon' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to dashboard' }).getAttribute('href')).toBe(
      '/dashboard',
    );
  });
});
