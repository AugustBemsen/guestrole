/** `GET /api/health` (Nest Terminus). 503 when a check is down. */
export interface HealthStatus {
  status: 'ok' | 'error' | 'shutting_down';
  info?: Record<string, { status: 'up' | 'down' }>;
  error?: Record<string, { status: 'up' | 'down'; message?: string }>;
  details: Record<string, { status: 'up' | 'down' }>;
}

/** `GET /api/health/jobs` (GR-23). 503 when any monitored job is stale. */
export interface JobsHealth {
  /** False on instances that do not run scheduled jobs; `jobs` is then empty. */
  enabled: boolean;
  jobs: {
    job: string;
    lastRunAt: string | null;
    lastOkAt: string | null;
    stale: boolean;
  }[];
}

/** `GET /api/health/version` (GR-35). */
export interface ApiVersion {
  /** Git commit of the running build; null when unknown (local runs). */
  commit: string | null;
  /** `test` until go-live switches Stripe to live keys. */
  stripeMode: 'test' | 'live';
}
