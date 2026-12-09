import { describe, expect, it } from 'vitest';
import { isStale, MONITORED_JOBS } from './heartbeat';

describe('isStale', () => {
  const now = new Date('2026-12-20T12:00:00Z');
  const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);
  const threshold = MONITORED_JOBS['project-deadlines'];

  it('alerts after 20 minutes without a successful run, not before', () => {
    expect(threshold).toBe(20 * 60_000);
    expect(isStale(minutesAgo(1), now, threshold, minutesAgo(600))).toBe(false);
    expect(isStale(minutesAgo(20), now, threshold, minutesAgo(600))).toBe(false);
    expect(isStale(minutesAgo(21), now, threshold, minutesAgo(600))).toBe(true);
  });

  it('a job that never ran counts from process start', () => {
    expect(isStale(null, now, threshold, minutesAgo(5))).toBe(false);
    expect(isStale(null, now, threshold, minutesAgo(25))).toBe(true);
  });

  it('a recent success wins over an old process start', () => {
    expect(isStale(minutesAgo(2), now, threshold, minutesAgo(10_000))).toBe(false);
  });
});
