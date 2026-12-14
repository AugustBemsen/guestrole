/** Jobs with a heartbeat and how long each may go without a successful run before it is stale. */
export const MONITORED_JOBS = {
  /** Every 5 minutes: frees spots whose 30-minute reservation ran out (GR-14). */
  'reservation-sweeper': 20 * 60_000,
  /** Every 10 seconds: sends every transactional email from the outbox (GR-5, GR-27). */
  'email-outbox': 20 * 60_000,
  /** Runs every minute; the ticket's bar is an alert after 20 minutes without a run. */
  'project-deadlines': 20 * 60_000,
  /** Runs every minute; a stuck refund queue means fans wait for money they are owed (GR-24). */
  refunds: 20 * 60_000,
  /** Every 10 seconds: builds materials ZIPs and deletes old ones (GR-20). */
  'material-exports': 20 * 60_000,
  /** Every 10 minutes: expires replacement requests and sends reminders (GR-21). */
  replacements: 40 * 60_000,
  /** Every 30 seconds: emails cast updates in batches of 50 (GR-22). */
  'update-deliveries': 20 * 60_000,
  /** Hourly: earnings become payable after the review window (GR-25). */
  'payout-eligibility': 3 * 3600_000,
  /** Daily at 09:00 UTC: C-E13 earnings notices (GR-26). */
  'earnings-notices': 26 * 3600_000,
  /** Daily at 10:00 UTC when PAYOUTS_AUTOMATIC=true: Stripe transfers to creators (GR-40). */
  'creator-payouts': 26 * 3600_000,
  /** Hourly: C-E08 casting closes soon, C-E09 production reminders (GR-27). */
  'project-reminders': 3 * 3600_000,
  /** Hourly: abandoned uploads (Q13, 7 days) and old rate-limit counters (GR-34). */
  cleanup: 3 * 3600_000,
  /** Every 30 seconds: malware scan of confirmed uploads (GR-39); a no-op run when MALWARE_SCAN=off. */
  'malware-scan': 20 * 60_000,
} as const;
export type MonitoredJob = keyof typeof MONITORED_JOBS;

/**
 * A job is stale when its last successful run is older than the threshold.
 * A job that has never run counts from when this process started, so a fresh
 * deploy is not stale before the job had a chance to run.
 */
export function isStale(
  lastOkAt: Date | null,
  now: Date,
  thresholdMs: number,
  processStartedAt: Date,
): boolean {
  const since = lastOkAt ?? processStartedAt;
  return now.getTime() - since.getTime() > thresholdMs;
}
