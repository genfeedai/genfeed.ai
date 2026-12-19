import { redactSensitiveString } from '@genfeedai/helpers/security/redact-sensitive-value.helper';
import type { Breadcrumb, Event, NodeOptions } from '@sentry/nestjs';

const HYPHENS_PATTERN = /-/g;

/**
 * Share of production requests traced. Enough for per-route p50/p95 on the API
 * without paying span overhead or Sentry quota on every request.
 */
export const PRODUCTION_TRACES_SAMPLE_RATE = 0.05;

/**
 * Outbound HTTP breadcrumbs record the full request URL. Some providers carry
 * a secret in the URL path (Discord webhooks, Telegram bot tokens), so every
 * URL a breadcrumb holds goes through the shared redactor before it is kept.
 */
export function redactBreadcrumbUrls(breadcrumb: Breadcrumb): Breadcrumb {
  if (typeof breadcrumb.message === 'string') {
    breadcrumb.message = redactSensitiveString(breadcrumb.message);
  }
  const data = breadcrumb.data;
  if (data) {
    for (const key of ['url', 'http.url', 'to', 'from']) {
      const value = data[key];
      if (typeof value === 'string') {
        data[key] = redactSensitiveString(value);
      }
    }
  }
  return breadcrumb;
}

/**
 * An error carries the address of the request that failed, and some of our own
 * routes take a key in the path. Keep the error and redact the address.
 */
export function redactEventUrls<
  TEvent extends Pick<Event, 'request' | 'tags' | 'transaction'>,
>(event: TEvent): TEvent {
  if (event.request?.url) {
    event.request.url = redactSensitiveString(event.request.url);
  }
  if (typeof event.tags?.url === 'string') {
    event.tags.url = redactSensitiveString(event.tags.url);
  }
  if (event.transaction) {
    event.transaction = redactSensitiveString(event.transaction);
  }
  return event;
}

/**
 * A video the person pointed us at that its host no longer serves: removed,
 * private or unavailable. The job fails and the person is told; there is
 * nothing for us to fix, and the same message surfaces in every layer that
 * carries the failure (the Files job, the API poll, the workflow node), so it
 * is dropped by message instead of at each of them.
 */
export const UNAVAILABLE_SOURCE_VIDEO_PATTERN =
  /yt-dlp exited with code \d+: ERROR: \[[\w:-]+\] [\w-]+: (?:This video is unavailable|Video unavailable|Private video|This video is private|This video has been removed|This video is no longer available|The uploader has not made this video available)/;

const SPAN_URL_KEYS = ['url.full', 'url.path', 'http.url', 'http.target'];

/**
 * The parts of Sentry's span payload that carry a request URL. SDK 11 streams
 * spans by default (`name` and `attributes`); the static transaction format
 * (`description` and `data`) is covered too.
 */
interface SpanWithUrls {
  attributes?: Record<string, unknown>;
  data?: Record<string, unknown>;
  description?: string;
  name?: string;
}

function redactUrlValues(values: Record<string, unknown> | undefined): void {
  if (!values) {
    return;
  }
  for (const key of SPAN_URL_KEYS) {
    const value = values[key];
    if (typeof value === 'string') {
      values[key] = redactSensitiveString(value);
    }
  }
}

/**
 * Sampled outbound HTTP spans carry the request URL in their name and URL
 * attributes, so a path-borne provider secret needs the same redaction as a
 * breadcrumb before the span is sent.
 */
export function redactSpanUrls<TSpan extends SpanWithUrls>(span: TSpan): TSpan {
  if (typeof span.name === 'string') {
    span.name = redactSensitiveString(span.name);
  }
  if (typeof span.description === 'string') {
    span.description = redactSensitiveString(span.description);
  }
  redactUrlValues(span.attributes);
  redactUrlValues(span.data);
  return span;
}

interface SentryConfigOptions {
  serviceName: string;
}

export function getSentryConfig(
  options: SentryConfigOptions,
): NodeOptions | null {
  if (process.env.SENTRY_ENABLED === 'false') {
    return null;
  }

  // Skip Sentry + OTEL instrumentation in dev unless explicitly opted in.
  // 36 OTEL packages would otherwise load on every rebuild.
  if (
    process.env.NODE_ENV === 'development' &&
    process.env.SENTRY_DEV !== 'true'
  ) {
    return null;
  }

  const dsn =
    process.env[
      `SENTRY_DSN_${options.serviceName.toUpperCase().replace(HYPHENS_PATTERN, '_')}`
    ] || process.env.SENTRY_DSN;

  if (!dsn) {
    return null;
  }

  return {
    beforeBreadcrumb: redactBreadcrumbUrls,
    // The SDK streams spans by default, so this receives `name` and
    // `attributes`; the structural type above also accepts the static shape.
    beforeSendSpan: redactSpanUrls as NodeOptions['beforeSendSpan'],
    dsn,
    environment: process.env.SENTRY_ENVIRONMENT || 'development',
    ignoreErrors: [UNAVAILABLE_SOURCE_VIDEO_PATTERN],
    // Send W3C `traceparent` beside `sentry-trace` and `baggage` so services
    // that only speak OpenTelemetry continue our traces.
    propagateTraceparent: true,
    release: process.env.npm_package_version || '1.0.0',
    // Never attach request bodies or IP/user defaults — prompt text must not
    // ride Sentry events in any environment, including staging and local opt-in.
    dataCollection: {
      cookies: false,
      databaseQueryData: false,
      genAI: { inputs: false, outputs: false },
      graphQL: { document: false, variables: false },
      httpBodies: [],
      httpHeaders: {
        request: { deny: ['forwarded', '-ip', 'remote-', 'via', '-user'] },
        response: { deny: ['forwarded', '-ip', 'remote-', 'via', '-user'] },
      },
      queues: false,
      urlQueryParams: { deny: ['forwarded', '-ip', 'remote-', 'via', '-user'] },
      userInfo: false,
    },
    // Production samples request traces for route latency; every other
    // environment stays at zero so dev and CI never emit spans.
    tracesSampleRate:
      process.env.NODE_ENV === 'production' ? PRODUCTION_TRACES_SAMPLE_RATE : 0,
  };
}
