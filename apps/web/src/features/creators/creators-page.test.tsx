import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { useUiStore } from '../../lib/ui-store';
import { CreatorsPage } from './creators-page';

// The app's client calls the relative `/api`; jsdom serves the page from its own origin.
const API = `${window.location.origin}/api`;
const requests: URL[] = [];
let respond: () => Response = () => HttpResponse.json(page([]));

function page(
  data: Array<{ id: string; displayName: string; slug: string | null; stripeReady: boolean }>,
) {
  return { data, count: data.length, total: data.length, page: 1, pageCount: 1 };
}

const server = setupServer(
  http.get(`${API}/creators`, ({ request }) => {
    requests.push(new URL(request.url));
    return respond();
  }),
);

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CreatorsPage />
    </QueryClientProvider>,
  );
}

beforeAll(() => {
  server.listen({ onUnhandledFrame: 'error' });
});
beforeEach(() => {
  requests.length = 0;
  useUiStore.setState({ onlyStripeReadyCreators: false });
});
afterEach(() => cleanup());
afterAll(() => server.close());

describe('CreatorsPage (useCreators against a mocked API)', () => {
  it('asks only for the rendered fields and renders the result', async () => {
    respond = () =>
      HttpResponse.json(
        page([
          { id: '1', displayName: 'Ada', slug: 'ada', stripeReady: true },
          { id: '2', displayName: 'Bo', slug: null, stripeReady: false },
        ]),
      );
    renderPage();

    expect(await screen.findByText('Ada')).toBeTruthy();
    expect(screen.getByText('/ada')).toBeTruthy();
    expect(screen.getByText(/no profile link yet · payouts not set up/)).toBeTruthy();

    const url = requests[0]!;
    expect(url.searchParams.get('fields')).toBe('displayName,slug,stripeReady');
    expect(url.searchParams.getAll('filter')).toEqual([]);
    expect(url.searchParams.get('sort')).toBe('createdAt,DESC');
    expect(url.searchParams.get('limit')).toBe('25');
  });

  it('sends a typed filter when the UI toggle is on, without hand-written filter strings', async () => {
    respond = () => HttpResponse.json(page([]));
    renderPage();
    await screen.findByText(/No creators yet/);

    fireEvent.click(screen.getByLabelText('Only ready for payouts'));
    await screen.findByText(/No creators yet/);
    await expect.poll(() => requests.length).toBe(2);
    expect(requests[1]!.searchParams.getAll('filter')).toEqual(['stripeReady||$eq||true']);
  });

  it('shows an error state when the API fails', async () => {
    respond = () => HttpResponse.json({ statusCode: 500, message: 'boom' }, { status: 500 });
    renderPage();
    expect(await screen.findByText('Could not load creators.')).toBeTruthy();
  });
});
