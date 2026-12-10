/** `GET /api/health` (Nest Terminus). 503 when a check is down. */
export interface HealthStatus {
  status: 'ok' | 'error' | 'shutting_down';
  info?: Record<string, { status: 'up' | 'down' }>;
  error?: Record<string, { status: 'up' | 'down'; message?: string }>;
  details: Record<string, { status: 'up' | 'down' }>;
}
