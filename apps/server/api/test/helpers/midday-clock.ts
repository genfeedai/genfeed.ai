import { vi } from 'vitest';

// A Thursday inside a month, so the day, the week and the month are all far away.
const MIDDAY = Date.parse('2026-09-24T12:00:00.000Z');

/**
 * Runs `Date` at its normal pace from a fixed midday, for tests that expect
 * several steps to fall on the same day. On the real clock a run that crosses
 * midnight spreads its credits over two days, and the product rightly counts
 * only the second one as today.
 *
 * The clock keeps moving, unlike Vitest's fake `Date`, because these tests order
 * rows by time and measure elapsed time. PostgreSQL and Redis keep the real
 * clock. `vi.unstubAllGlobals()` restores `Date`.
 */
export function startMiddayClock(): void {
  const startedAt = performance.now();
  const now = () => Math.floor(MIDDAY + performance.now() - startedAt);
  vi.stubGlobal(
    'Date',
    new Proxy(Date, {
      construct: (target, args, newTarget) =>
        Reflect.construct(target, args.length ? args : [now()], newTarget),
      get: (target, key) => (key === 'now' ? now : Reflect.get(target, key)),
    }),
  );
}
