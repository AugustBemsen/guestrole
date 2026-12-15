import { HttpClient } from './http-client';

/**
 * The app-wide client. Dev leaves the base URL at `/api` and lets Vite proxy
 * it; a deployed build calls `configureApiClient({ baseUrl: VITE_API_URL })`.
 */
export const apiClient = new HttpClient({
  baseUrl: '/api',
  refreshPath: '/auth/refresh',
  // Signed-out auth calls: a 401 here is a wrong password or a dead link token.
  noRefreshPaths: [
    '/auth/register',
    '/auth/login',
    '/auth/logout',
    '/auth/verify',
    '/auth/forgot',
    '/auth/reset',
    '/auth/email/confirm',
  ],
});

export const configureApiClient = apiClient.configure.bind(apiClient);
