import { LEGAL_DOCUMENTS } from '@guestrole/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { cleanup, render, screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { router as appRouter } from '../../app/router';
import { LEGAL_CONTENT } from './legal-content';

const API = `${window.location.origin}/api`;

const server = setupServer(
  http.get(`${API}/legal`, () =>
    HttpResponse.json({ legalFinal: false, supportEmail: 'help@example.com', documents: [] }),
  ),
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
afterEach(cleanup);
afterAll(() => server.close());

describe('legal pages (W05 to W08)', () => {
  it.each([
    ['terms', 'Terms of Service'],
    ['privacy', 'Privacy Policy'],
    ['refunds', 'Refund & Cancellation Policy'],
    ['guidelines', 'Creator & Content Guidelines'],
  ] as const)('/legal/%s shows its title, contents and numbered sections', async (slug, title) => {
    renderAt(`/legal/${slug}`);
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeTruthy();
    const sections = LEGAL_CONTENT[slug].sections;
    const contents = within(screen.getByRole('navigation', { name: 'Contents' }));
    const links = contents.getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(sections.map((s) => `#${s.id}`));
    expect(
      screen.getByRole('heading', { level: 2, name: `1. ${sections[0]!.title}` }).closest('section')
        ?.id,
    ).toBe(sections[0]!.id);
    const footer = within(screen.getByRole('navigation', { name: 'Legal and support' }));
    expect(footer.getByRole('link', { current: 'page' }).textContent).toBe(title);
  });

  it('says the text is a draft and shows the version and effective date', async () => {
    renderAt('/legal/terms');
    const doc = LEGAL_DOCUMENTS.find((d) => d.slug === 'terms')!;
    expect(
      await screen.findByText(new RegExp(`Draft · Version ${doc.version} · Effective`)),
    ).toBeTruthy();
  });

  it('offers the support email from the API', async () => {
    renderAt('/legal/privacy');
    const link = await screen.findByRole('link', { name: 'help@example.com' });
    expect(link.getAttribute('href')).toBe('mailto:help@example.com');
    expect(screen.getByRole('button', { name: 'Copy support email' })).toBeTruthy();
  });

  it('treats an unknown policy as not found', async () => {
    const router = renderAt('/legal/cookies');
    await screen.findByText(/not found/i);
    expect(
      router.state.matches.some((m) => m.routeId === '/legal/$slug' && m.status === 'success'),
    ).toBe(false);
  });
});
