import { getWideEvent } from './wide-event.context';
import type { WideEventRecord } from './wide-event.interface';

/**
 * Names of the request outcomes worth tracing back to a client address. One
 * field (`security_event`) so a single query finds every one of them.
 */
export const SECURITY_EVENTS = [
  'access_denied',
  'admin_access_refused',
  'auth_failed',
  'outbound_destination_blocked',
  'rate_limited',
  'webhook_signature_invalid',
] as const;

export type SecurityEventName = (typeof SECURITY_EVENTS)[number];

/** Marks the current request as a security event. The first mark wins. */
export function markSecurityEvent(name: SecurityEventName): void {
  const event = getWideEvent();
  if (event && event.security_event === undefined) event.security_event = name;
}

/** What a failing status says when no code marked the request more precisely. */
export function deriveSecurityEvent(
  statusCode: number | undefined,
): SecurityEventName | undefined {
  if (statusCode === 401) return 'auth_failed';
  if (statusCode === 403) return 'access_denied';
  if (statusCode === 429) return 'rate_limited';
  return undefined;
}

const BUDGET_WINDOW_MS = 60_000;
/** One address cannot write more than this many security events per window. */
const PER_CLIENT_LIMIT = 30;
/** Nor can a whole process, so a spread-out flood cannot fill the log group. */
const GLOBAL_LIMIT = 300;
const MAX_TRACKED_CLIENTS = 5_000;

/**
 * Bounds how many security events one process writes, so a flood of rejected
 * requests cannot flood the logs (and the CloudWatch ingestion bill). Events
 * over budget are dropped and counted; the next event that fits carries the
 * count as `suppressed_security_events`, so an alarm and a reader still see
 * that the burst happened.
 */
export class SecurityEventBudget {
  private windowStart = 0;
  private globalCount = 0;
  private suppressed = 0;
  private readonly perClient = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  /** True when the event may be written. Stamps the carried suppressed count. */
  admit(event: WideEventRecord): boolean {
    const time = this.now();
    if (time - this.windowStart >= BUDGET_WINDOW_MS) {
      this.windowStart = time;
      this.globalCount = 0;
      this.perClient.clear();
    }

    const clientKey =
      typeof event.client_ip === 'string' ? event.client_ip : 'unknown';
    const clientCount = this.perClient.get(clientKey) ?? 0;
    if (
      this.globalCount >= GLOBAL_LIMIT ||
      clientCount >= PER_CLIENT_LIMIT ||
      (!this.perClient.has(clientKey) &&
        this.perClient.size >= MAX_TRACKED_CLIENTS)
    ) {
      this.suppressed += 1;
      return false;
    }

    this.globalCount += 1;
    this.perClient.set(clientKey, clientCount + 1);
    if (this.suppressed > 0) {
      event.suppressed_security_events = this.suppressed;
      this.suppressed = 0;
    }
    return true;
  }
}
