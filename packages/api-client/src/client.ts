import { HttpClient } from './http-client';

/**
 * The app-wide client. Dev leaves the base URL at `/api` and lets Vite proxy
 * it; a deployed build calls `configureApiClient({ baseUrl: VITE_API_URL })`.
 */
export const apiClient = new HttpClient({ baseUrl: '/api' });

export const configureApiClient = apiClient.configure.bind(apiClient);
