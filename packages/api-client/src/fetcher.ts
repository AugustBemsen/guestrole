/**
 * The one fetch every generated hook goes through. Set the base URL once at
 * app start (the web app leaves it empty and lets Vite proxy /api in dev).
 */
let baseUrl = '';
let getToken: (() => string | null | undefined) | undefined;

export function configureApiClient(options: {
  baseUrl?: string;
  getToken?: () => string | null | undefined;
}): void {
  baseUrl = options.baseUrl ?? '';
  getToken = options.getToken;
}

export class ApiError<T = unknown> extends Error {
  constructor(
    public readonly status: number,
    public readonly body: T,
  ) {
    super(`API request failed with ${status}`);
  }
}

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  const token = getToken?.();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const res = await fetch(`${baseUrl}${url}`, { ...init, headers, credentials: 'include' });
  const text = await res.text();
  const body = text ? JSON.parse(text) : undefined;
  if (!res.ok) throw new ApiError(res.status, body);
  // Orval's fetch client expects { data, status, headers }.
  return { data: body, status: res.status, headers: res.headers } as T;
}

export type ErrorType<E> = ApiError<E>;
export type BodyType<B> = B;
