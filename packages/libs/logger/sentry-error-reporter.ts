import {
  isObjectLike,
  readString,
} from '@genfeedai/contracts/constants/type-guards.constant';

const UUID_PATTERN =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const OBJECT_ID_PATTERN = /\b[0-9a-f]{24}\b/gi;
const NUMBER_PATTERN = /\d+/g;

/** Nest's own handler logs uncaught exceptions; the Sentry filter already reports them. */
const SENTRY_HANDLED_SERVICES = new Set(['ExceptionsHandler']);

/** A repeat of the same message inside this window adds no new information. */
export const SENTRY_REPORT_THROTTLE_MS = 5 * 60 * 1000;
const MAX_TRACKED_FINGERPRINTS = 500;

export interface LoggedErrorReportInput {
  /** Redacted log context (service, operation, caller fields). */
  context?: Record<string, unknown>;
  /** Redacted, serialised error that the log line carries. */
  errorData?: unknown;
  message: string;
  trace?: unknown;
}

/**
 * A provider refused work because the platform's own account there is out of
 * credit, or throttled it for a low balance. An error that carries this under
 * `providerBalance` is reported as one issue per provider, apart from the
 * call site's generic "failed" issue, so a low balance can be alerted on.
 */
export interface ProviderBalanceFailure {
  failure: 'insufficient-credit' | 'throttled' | 'low-balance';
  provider: string;
}

export interface LoggedErrorReport {
  error: Error;
  extra: Record<string, unknown>;
  fingerprint: string[];
  tags: Record<string, string>;
}

/** Collapses ids and counts so one failing call site groups into one Sentry issue. */
export function normalizeErrorMessageForFingerprint(message: string): string {
  return message
    .replace(UUID_PATTERN, '<id>')
    .replace(OBJECT_ID_PATTERN, '<id>')
    .replace(NUMBER_PATTERN, '<n>')
    .slice(0, 200);
}

function readHttpExceptionStatus(value: unknown): number | null {
  if (
    value &&
    typeof value === 'object' &&
    'getStatus' in value &&
    typeof (value as { getStatus: unknown }).getStatus === 'function'
  ) {
    const status = (value as { getStatus: () => unknown }).getStatus();
    return typeof status === 'number' ? status : null;
  }
  return null;
}

/**
 * A provider that answers one of these to a user's call (a Google Ads account
 * the user cannot read, an Instagram media that is gone, a rate limit) is a
 * condition of that account, and the call site rethrows it to a caller that
 * handles it. 401, 402 and 5xx stay reported: a revoked platform key, spent
 * credits and a provider outage are ours to see.
 */
const HANDLED_UPSTREAM_STATUSES = new Set([400, 403, 404, 410, 422, 429]);

/**
 * The answers that blame the request's shape: a field, parameter or path the
 * provider does not have, or a body or query it cannot parse. No customer
 * account can cause these, so they are our bug even though they arrive as a
 * 400 or 422. Anything less certain stays a condition of the account.
 */
const MALFORMED_REQUEST_STATUSES = new Set([400, 422]);
const MALFORMED_REQUEST_PATTERN =
  /nonexisting field|unknown (?:name "|path components|(?:request |query )?(?:argument|field|parameter))|unrecognized (?:request )?(?:argument|field|parameter)|query parameter \[[^\]]+\] is not one of|invalid json payload|\bsyntax error\b/i;

interface UpstreamFailure {
  host: string | null;
  message: string | null;
  status: number;
}

/** Reads only the provider's own message, never text it echoes elsewhere. */
function readUpstreamMessage(data: unknown): string | null {
  if (!isObjectLike(data)) return readString(data) ?? null;
  const firstError = Array.isArray(data.errors) ? data.errors[0] : undefined;
  for (const holder of [data.error, firstError, data]) {
    const message = isObjectLike(holder)
      ? (readString(holder.message) ?? readString(holder.detail))
      : readString(holder);
    if (message) return message;
  }
  return null;
}

function readUrlHost(url: unknown): string | null {
  return typeof url === 'string' && URL.canParse(url)
    ? new URL(url).hostname
    : null;
}

function readUpstreamFailure(value: unknown): UpstreamFailure | null {
  if (!isObjectLike(value) || value.isAxiosError !== true) return null;
  const { config, response } = value;
  if (!isObjectLike(response) || typeof response.status !== 'number')
    return null;
  return {
    host: isObjectLike(config) ? readUrlHost(config.url) : null,
    message: readUpstreamMessage(response.data),
    status: response.status,
  };
}

function findUpstreamFailure(trace: unknown): UpstreamFailure | null {
  return (
    readUpstreamFailure(trace) ??
    (isObjectLike(trace) ? readUpstreamFailure(trace.error) : null)
  );
}

/** One issue per provider and complaint, whichever call sites logged it. */
function readMalformedRequestFingerprint(
  failure: UpstreamFailure | null,
): string[] | null {
  if (
    !failure?.message ||
    !MALFORMED_REQUEST_STATUSES.has(failure.status) ||
    !MALFORMED_REQUEST_PATTERN.test(failure.message)
  )
    return null;
  return [
    'provider-request-malformed',
    failure.host ?? 'unknown-host',
    normalizeErrorMessageForFingerprint(failure.message),
  ];
}

/**
 * Callers pass the caught exception either as the trace or, far more often, as
 * the `error` field of a context object (`logger.error(msg, { error, id })`).
 * Both carry the same HTTP status.
 */
function readHttpStatus(trace: unknown): number | null {
  const direct = readHttpExceptionStatus(trace);
  if (direct !== null) return direct;
  if (trace && typeof trace === 'object' && 'error' in trace) {
    return readHttpExceptionStatus((trace as { error: unknown }).error);
  }
  return null;
}

function readProviderBalanceFailure(
  value: unknown,
): ProviderBalanceFailure | null {
  if (!value || typeof value !== 'object') return null;
  const balance = (value as { providerBalance?: unknown }).providerBalance;
  if (!balance || typeof balance !== 'object') return null;
  const { failure, provider } = balance as Record<string, unknown>;
  const kind =
    failure === 'insufficient-credit' ||
    failure === 'throttled' ||
    failure === 'low-balance'
      ? failure
      : null;
  return kind && typeof provider === 'string' && provider.length > 0
    ? { failure: kind, provider }
    : null;
}

/** Wrappers around one provider error: job id, client-facing exception. */
const MAX_CAUSE_DEPTH = 5;

/** The balance failure an error carries itself or as the cause it wraps. */
export function findCausedProviderBalanceFailure(
  error: unknown,
): ProviderBalanceFailure | null {
  let current = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth += 1) {
    const balance = readProviderBalanceFailure(current);
    if (balance) return balance;
    if (!(current instanceof Error)) return null;
    current = current.cause;
  }
  return null;
}

/** One issue per provider, whichever call site or filter reports it. */
export function providerBalanceFingerprint(
  balance: ProviderBalanceFailure,
): string[] {
  return ['provider-balance', balance.provider];
}

/**
 * Callers pass the caught exception either as the trace or as the `error`
 * field of a context object, like the HTTP status reads above.
 */
function findProviderBalanceFailure(
  trace: unknown,
): ProviderBalanceFailure | null {
  return (
    findCausedProviderBalanceFailure(trace) ??
    (trace && typeof trace === 'object' && 'error' in trace
      ? findCausedProviderBalanceFailure((trace as { error: unknown }).error)
      : null)
  );
}

/**
 * Decides whether a `LoggerService.error` call is a server fault worth a Sentry
 * event and shapes it. Expected client errors (HTTP 4xx) and errors Nest's
 * exception handler already hands to Sentry are not reported. A provider 4xx
 * is reported only when it says our request itself is malformed.
 */
export function buildLoggedErrorReport(
  input: LoggedErrorReportInput,
): LoggedErrorReport | null {
  const service = readString(input.context?.service) ?? null;
  if (service && SENTRY_HANDLED_SERVICES.has(service)) return null;

  const status = readHttpStatus(input.trace);
  if (status !== null && status < 500) return null;
  const upstream = findUpstreamFailure(input.trace);
  const malformedRequest = readMalformedRequestFingerprint(upstream);
  if (
    upstream &&
    !malformedRequest &&
    HANDLED_UPSTREAM_STATUSES.has(upstream.status)
  )
    return null;

  const error =
    input.trace instanceof Error ? input.trace : new Error(input.message);
  const operation = readString(input.context?.operation) ?? null;
  const tags: Record<string, string> = { source: 'logger.error' };
  if (service) tags.service = service;
  if (operation) tags.operation = operation;
  const balance = findProviderBalanceFailure(input.trace);
  if (balance) {
    tags.provider = balance.provider;
    tags.providerBalance = balance.failure;
  }

  if (malformedRequest) {
    tags.providerRequest = 'malformed';
    if (upstream?.host) tags.providerHost = upstream.host;
  }

  return {
    error,
    extra: {
      ...input.context,
      loggedMessage: input.message,
      ...(input.errorData !== undefined && { loggedError: input.errorData }),
    },
    fingerprint: balance
      ? providerBalanceFingerprint(balance)
      : (malformedRequest ?? [
          'logger.error',
          normalizeErrorMessageForFingerprint(input.message),
        ]),
    tags,
  };
}

/** Per-process limiter so a burst of one message becomes one event per window. */
export class SentryReportThrottle {
  private readonly lastSentAt = new Map<string, number>();

  constructor(private readonly windowMs = SENTRY_REPORT_THROTTLE_MS) {}

  shouldReport(fingerprint: string[], nowMs: number): boolean {
    const key = fingerprint.join('\u0000');
    const last = this.lastSentAt.get(key);
    if (last !== undefined && nowMs - last < this.windowMs) return false;
    if (this.lastSentAt.size >= MAX_TRACKED_FINGERPRINTS) {
      this.lastSentAt.clear();
    }
    this.lastSentAt.set(key, nowMs);
    return true;
  }
}
