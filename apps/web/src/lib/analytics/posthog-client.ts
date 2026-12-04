'use client';

import { isSaaS } from '@genfeedai/config/deployment';
import { logger } from '@services/core/logger.service';
import { readConsentChoice } from '@ui/shell/consent';
import { pushGoogleTagManagerEvent } from '@ui/shell/google-tag-manager';
import type {
  CaptureResult,
  PostHogInterface,
  RequestResponse,
} from 'posthog-js';
import {
  ANALYTICS_EVENTS,
  type AnalyticsEvent,
  type AnalyticsEventProperties,
  type AnalyticsPageviewProperties,
} from './analytics-events';
import { sanitizeAnalyticsUrl } from './analytics-url';
import {
  type BrandOsFunnelStage,
  claimBrandOsFunnelStage,
  hasAcceptedBrandOsDraft,
  markBrandOsDraftAccepted,
} from './brand-os-funnel-dedupe';

const POSTHOG_PROJECT_KEY_PATTERN = /^phc_[A-Za-z0-9]+$/;

/**
 * Gated PostHog client for Genfeed Cloud product analytics (issue #1178).
 *
 * Hard privacy boundary: analytics only ever activates inside the cloud
 * deployment boundary. In self-hosted (Community) and desktop builds the client
 * is never constructed, no script is loaded, and no network request is made —
 * this is a privacy commitment, not an operator-managed toggle. `posthog-js` is
 * pulled in via a dynamic `import()` so its bytes never execute (and are
 * code-split out of the critical path) unless the gate resolves to enabled.
 *
 * All capture calls are fire-and-forget and defensively wrapped: a failed load,
 * unreachable ingestion endpoint, or SDK error must never block, delay, or throw
 * into the user-facing action being tracked, and must never reach Sentry.
 */

const POSTHOG_KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;
const POSTHOG_HOST =
  process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://eu.i.posthog.com';

interface PendingPageview {
  app?: string;
  key: string;
  url: string;
}

interface PendingAnalyticsEvent {
  attempts: number;
  event: AnalyticsEvent;
  onceKey: string | null;
  properties: AnalyticsEventProperties[AnalyticsEvent];
}

type AnalyticsClient = Pick<
  PostHogInterface,
  | 'capture'
  | 'get_property'
  | 'getGroups'
  | 'group'
  | 'identify'
  | 'reset'
  | 'resetGroups'
>;

let client: AnalyticsClient | null = null;
let hasInitStarted = false;
let lastCapturedPageviewKey: string | null = null;
let pendingIdentity: AnalyticsUserIdentity | null = null;
// undefined = no instruction, null = explicit clear, string = active group.
let pendingOrganizationId: string | null | undefined;
let pendingPageview: PendingPageview | null = null;
let pendingEventRetryTimer: number | null = null;
let hasHydratedPendingEvents = false;
let shouldEnsureAnonymous = false;
let shouldResetAnalytics = false;

/**
 * Who a signup is, so the people who created an account can be followed up.
 * Sent as PostHog person properties, and only for an external account whose
 * visitor has not declined consent.
 */
export interface AnalyticsUserProfile {
  email: string;
  name?: string;
  organizationId?: string;
}

export interface AnalyticsUserIdentity {
  id: string;
  isInternal: boolean;
  profile?: AnalyticsUserProfile;
}

/** The person keys the `before_send` scrub lets through `$set`, and only there. */
const PERSON_PROFILE_KEYS = ['email', 'name', 'organization_id'] as const;
const PERSON_PROFILE_EVENTS = new Set(['$identify', '$set']);
const MAX_PERSON_EMAIL_LENGTH = 254;
const MAX_PERSON_TEXT_LENGTH = 120;

const pendingAnalyticsEvents: PendingAnalyticsEvent[] = [];
const pendingOnceKeys = new Set<string>();
const capturedOnceKeys = new Set<string>();

/**
 * SDK bootstrap is deliberately deferred, so every product capture must survive
 * the interval between the user action and the dynamic import resolving.
 */
const MAX_PENDING_ANALYTICS_EVENTS = 100;
const MAX_CAPTURE_RETRIES = 2;
const CAPTURE_RETRY_DELAY_MS = 1000;
const ONCE_STORAGE_PREFIX = 'genfeed.analytics.once.v1';
const PENDING_EVENTS_STORAGE_KEY = 'genfeed.analytics.pending.v1';

const FIRST_ONLY_ANALYTICS_EVENTS: ReadonlySet<AnalyticsEvent> = new Set([
  ANALYTICS_EVENTS.FIRST_CREDIT_PURCHASED,
  ANALYTICS_EVENTS.FIRST_SUCCESSFUL_PUBLISH,
  ANALYTICS_EVENTS.ONBOARDING_COMPLETED,
]);

/**
 * True only when the app is a cloud-connected, non-desktop build with a
 * valid PostHog project token. Resolved fresh so tests can flip env/mode
 * between cases; in production the inputs are fixed for the lifetime of the
 * session.
 */
export function isAnalyticsEnabled(): boolean {
  return POSTHOG_PROJECT_KEY_PATTERN.test(POSTHOG_KEY ?? '') && isSaaS();
}

/**
 * Property keys that can hold free-text (page titles, search terms) and must
 * never leave the client (issue #1178, FR8). `title` is `document.title` on
 * $pageview; `utm_term`/`ph_keyword` are free-text search-campaign params.
 */
const FREE_TEXT_PROPERTY_KEYS = new Set([
  'description',
  'label',
  'name',
  'ph_keyword',
  'title',
  'utm_term',
]);
/**
 * The SDK also stores campaign params under prefixed keys (`$initial_utm_term`,
 * `$session_entry_utm_term`), which the exact-name set above would miss.
 */
const FREE_TEXT_PROPERTY_SUFFIX_PATTERN = /(?:^|_)(?:utm_term|ph_keyword)$/i;
const SENSITIVE_PROPERTY_KEY_PATTERN =
  /(billing|card|completion|content|cookie|credential|cvv|email|message|password|payment|prompt|secret|stripe|text|token)/i;
const EMAIL_LIKE_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CREDENTIAL_LIKE_RE =
  /^(?:bearer\s+|eyJ[A-Za-z0-9_-]+\.|p(?:hc|hx)_[A-Za-z0-9]+|(?:pk|sk)_(?:live|test)_[A-Za-z0-9]+|(?:cs|pi|pm|seti|src|tok)_[A-Za-z0-9_]+$)/i;
const PAYMENT_CARD_LIKE_RE = /^\d{13,19}$/;
/**
 * A property value worth sanitising as a URL: absolute or path-relative, in
 * any scheme casing, after trimming (campaign params arrive verbatim).
 */
const URL_LIKE_RE = /^(?:https?:\/\/|\/)/i;
/**
 * Any other value still carrying a URL marker (`scheme:/`, `scheme:\`, `//`,
 * a URL embedded mid-string, backslash forms) cannot be templated safely, so
 * it is dropped rather than passed through.
 */
const EMBEDDED_URL_RE = /[a-z][a-z0-9+.-]*:[\\/]|[\\/]{2}/i;
/** Bound on recursion into nested property bags ($set/$set_once/$groups). */
const MAX_SCRUB_DEPTH = 6;
const BLOCKED_PROPERTY_VALUE = Symbol('blocked-analytics-property');

function isDateObject(value: object): boolean {
  return Object.prototype.toString.call(value) === '[object Date]';
}

/**
 * Recursively reduce a property value to its privacy-safe form: URL-bearing
 * strings become bounded route templates; everything else passes through.
 * Plain objects/arrays are copied while nested $set/$set_once payloads are
 * scrubbed, so analytics cannot mutate application-owned state by reference.
 */
function scrubPropertyValue(value: unknown, depth: number): unknown {
  if (typeof value === 'string') {
    if (
      EMAIL_LIKE_RE.test(value) ||
      CREDENTIAL_LIKE_RE.test(value) ||
      PAYMENT_CARD_LIKE_RE.test(value)
    ) {
      return BLOCKED_PROPERTY_VALUE;
    }
    const trimmed = value.trim();
    if (URL_LIKE_RE.test(trimmed)) {
      return sanitizeAnalyticsUrl(trimmed);
    }
    return EMBEDDED_URL_RE.test(trimmed) ? BLOCKED_PROPERTY_VALUE : value;
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (depth >= MAX_SCRUB_DEPTH) {
    if (Array.isArray(value)) {
      return [];
    }
    return isDateObject(value) ? value : {};
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      const scrubbed = scrubPropertyValue(item, depth + 1);
      return scrubbed === BLOCKED_PROPERTY_VALUE ? [] : [scrubbed];
    });
  }
  if (isDateObject(value)) {
    return value;
  }
  if (Object.prototype.toString.call(value) !== '[object Object]') {
    return {};
  }
  const record = value as Record<string, unknown>;
  const scrubbed: Record<string, unknown> = {};
  for (const key of Object.keys(record)) {
    if (
      FREE_TEXT_PROPERTY_KEYS.has(key.toLowerCase()) ||
      FREE_TEXT_PROPERTY_SUFFIX_PATTERN.test(key) ||
      SENSITIVE_PROPERTY_KEY_PATTERN.test(key)
    ) {
      continue;
    }
    const scrubbedValue = scrubPropertyValue(record[key], depth + 1);
    if (scrubbedValue !== BLOCKED_PROPERTY_VALUE) {
      scrubbed[key] = scrubbedValue;
    }
  }
  return scrubbed;
}

function isPersonProfileValue(key: string, value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  if (key === 'email') {
    return value.length <= MAX_PERSON_EMAIL_LENGTH && EMAIL_LIKE_RE.test(value);
  }
  const trimmed = value.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= MAX_PERSON_TEXT_LENGTH &&
    !EMAIL_LIKE_RE.test(trimmed) &&
    !URL_LIKE_RE.test(trimmed) &&
    !EMBEDDED_URL_RE.test(trimmed) &&
    !CREDENTIAL_LIKE_RE.test(trimmed)
  );
}

/**
 * The person `$set` of an identify. Email, name and organization id are the
 * one narrow exception to the scrub, and only on the events that set a person;
 * every other key and every event `properties` bag still goes through the
 * recursive scrub, so an `email` on an event is dropped.
 */
function scrubPersonSet(
  eventName: string | undefined,
  set: Record<string, unknown>,
): unknown {
  const kept: Record<string, string> = {};
  const rest: Record<string, unknown> = { ...set };
  const canCarryProfile =
    eventName !== undefined && PERSON_PROFILE_EVENTS.has(eventName);
  for (const key of PERSON_PROFILE_KEYS) {
    const value = set[key];
    delete rest[key];
    if (canCarryProfile && isPersonProfileValue(key, value)) {
      kept[key] = key === 'email' ? value : value.trim();
    }
  }
  const scrubbed = scrubPropertyValue(rest, 0);
  return { ...(scrubbed as Record<string, unknown>), ...kept };
}

/**
 * `before_send` hook — the final-payload scrub applied to every outbound event.
 * Runs after PostHog has assembled all auto-properties ($current_url, $referrer,
 * $pathname, $initial_current_url, document.title, …) and person $set/$set_once
 * bags, so it is the one place that guarantees no free-text or raw tenant URL
 * ever reaches ingestion. `sanitize_properties` is deprecated in posthog-js and
 * does not see the final $set, so it is deliberately not used.
 */
function scrubEventProperties(
  event: CaptureResult | null,
): CaptureResult | null {
  if (event?.properties) {
    const transport = pickTransportProperties(event.properties);
    event.properties = {
      ...(scrubPropertyValue(event.properties, 0) as typeof event.properties),
      ...transport,
    };
  }
  // posthog-js sends person updates (initial URL, referrer, campaign params)
  // as top-level `$set`/`$set_once`, outside `properties`.
  if (event?.$set) {
    event.$set = scrubPersonSet(event.event, event.$set) as typeof event.$set;
  }
  if (event?.$set_once) {
    event.$set_once = scrubPropertyValue(
      event.$set_once,
      0,
    ) as typeof event.$set_once;
  }
  return event;
}

/**
 * Properties posthog-js adds for routing rather than description. `token` is
 * the public project key: its name matches the sensitive-key pattern and its
 * `phc_` value matches the credential pattern, so the scrub would strip it and
 * ingestion would reject every event as unattributed to any project.
 */
const POSTHOG_TRANSPORT_PROPERTY_KEYS = ['token', 'distinct_id'] as const;

function pickTransportProperties(
  properties: CaptureResult['properties'],
): Partial<CaptureResult['properties']> {
  const transport: Partial<CaptureResult['properties']> = {};
  for (const key of POSTHOG_TRANSPORT_PROPERTY_KEYS) {
    if (typeof properties[key] === 'string') {
      transport[key] = properties[key];
    }
  }
  return transport;
}

type AnalyticsDeliveryFailureCode =
  | 'posthog_capture_failed'
  | 'posthog_capture_retry_exhausted'
  | 'posthog_init_failed'
  | 'posthog_pending_queue_full'
  | 'posthog_request_failed';

function reportAnalyticsDeliveryFailure(
  code: AnalyticsDeliveryFailureCode,
  context: { event?: AnalyticsEvent; statusCode?: number } = {},
): void {
  logger.error('PostHog analytics delivery failed', {
    code,
    ...context,
    reportToSentry: false,
  });
}

function reportPostHogRequestFailure(response: RequestResponse): void {
  reportAnalyticsDeliveryFailure('posthog_request_failed', {
    statusCode: response.statusCode,
  });
}

function resolveOnceKey(event: AnalyticsEvent): string | null {
  if (!(pendingIdentity && FIRST_ONLY_ANALYTICS_EVENTS.has(event))) {
    return null;
  }

  return `${ONCE_STORAGE_PREFIX}:${encodeURIComponent(pendingIdentity.id)}:${event}`;
}

function hasCapturedOnce(onceKey: string): boolean {
  if (capturedOnceKeys.has(onceKey)) {
    return true;
  }

  try {
    return window.localStorage.getItem(onceKey) === '1';
  } catch {
    return false;
  }
}

function rememberCapturedOnce(onceKey: string): void {
  capturedOnceKeys.add(onceKey);
  try {
    window.localStorage.setItem(onceKey, '1');
  } catch {
    // In-memory deduplication still protects this browser session.
  }
}

function isStoredPendingEvent(value: unknown): value is PendingAnalyticsEvent {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }

  const candidate = value as Partial<PendingAnalyticsEvent>;
  return (
    typeof candidate.attempts === 'number' &&
    Number.isInteger(candidate.attempts) &&
    candidate.attempts >= 0 &&
    typeof candidate.event === 'string' &&
    Object.values(ANALYTICS_EVENTS).includes(candidate.event) &&
    (candidate.onceKey === null || typeof candidate.onceKey === 'string') &&
    Boolean(
      candidate.properties &&
        typeof candidate.properties === 'object' &&
        !Array.isArray(candidate.properties),
    )
  );
}

function persistPendingAnalyticsEvents(): void {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    if (pendingAnalyticsEvents.length === 0) {
      window.sessionStorage.removeItem(PENDING_EVENTS_STORAGE_KEY);
      return;
    }

    window.sessionStorage.setItem(
      PENDING_EVENTS_STORAGE_KEY,
      JSON.stringify(pendingAnalyticsEvents),
    );
  } catch {
    // The in-memory queue remains available when browser storage is blocked.
  }
}

function hydratePendingAnalyticsEvents(): void {
  if (hasHydratedPendingEvents || typeof window === 'undefined') {
    return;
  }
  hasHydratedPendingEvents = true;

  try {
    const serialized = window.sessionStorage.getItem(
      PENDING_EVENTS_STORAGE_KEY,
    );
    if (!serialized) {
      return;
    }

    const stored = JSON.parse(serialized) as unknown;
    if (!Array.isArray(stored)) {
      window.sessionStorage.removeItem(PENDING_EVENTS_STORAGE_KEY);
      return;
    }

    for (const candidate of stored.slice(0, MAX_PENDING_ANALYTICS_EVENTS)) {
      if (!isStoredPendingEvent(candidate)) {
        continue;
      }

      const onceKey = candidate.onceKey;
      if (
        onceKey &&
        (pendingOnceKeys.has(onceKey) || hasCapturedOnce(onceKey))
      ) {
        continue;
      }

      pendingAnalyticsEvents.push({
        ...candidate,
        properties: scrubPropertyValue(
          candidate.properties,
          0,
        ) as PendingAnalyticsEvent['properties'],
      });
      if (onceKey) {
        pendingOnceKeys.add(onceKey);
      }
    }
    persistPendingAnalyticsEvents();
  } catch {
    try {
      window.sessionStorage.removeItem(PENDING_EVENTS_STORAGE_KEY);
    } catch {
      // Storage is unavailable; nothing else to clear.
    }
  }
}

function createPendingAnalyticsEvent<E extends AnalyticsEvent>(
  event: E,
  properties: AnalyticsEventProperties[E],
): PendingAnalyticsEvent {
  return {
    attempts: 0,
    event,
    onceKey: resolveOnceKey(event),
    properties: scrubPropertyValue(
      properties,
      0,
    ) as AnalyticsEventProperties[AnalyticsEvent],
  };
}

function enqueuePendingAnalyticsEvent(pending: PendingAnalyticsEvent): void {
  if (
    pending.onceKey &&
    (pendingOnceKeys.has(pending.onceKey) || hasCapturedOnce(pending.onceKey))
  ) {
    return;
  }

  if (pendingAnalyticsEvents.length >= MAX_PENDING_ANALYTICS_EVENTS) {
    reportAnalyticsDeliveryFailure('posthog_pending_queue_full', {
      event: pending.event,
    });
    return;
  }

  pendingAnalyticsEvents.push(pending);
  if (pending.onceKey) {
    pendingOnceKeys.add(pending.onceKey);
  }
  persistPendingAnalyticsEvents();
}

function deliverAnalyticsEvent(pending: PendingAnalyticsEvent): boolean {
  if (!client) {
    return false;
  }
  if (pending.onceKey && hasCapturedOnce(pending.onceKey)) {
    pendingOnceKeys.delete(pending.onceKey);
    return true;
  }

  try {
    client.capture(pending.event, pending.properties);
    if (pending.onceKey) {
      pendingOnceKeys.delete(pending.onceKey);
      rememberCapturedOnce(pending.onceKey);
    }
    return true;
  } catch {
    reportAnalyticsDeliveryFailure('posthog_capture_failed', {
      event: pending.event,
    });
    return false;
  }
}

function schedulePendingEventRetry(): void {
  if (
    pendingEventRetryTimer !== null ||
    pendingAnalyticsEvents.length === 0 ||
    !client
  ) {
    return;
  }

  pendingEventRetryTimer = window.setTimeout(() => {
    pendingEventRetryTimer = null;
    flushPendingAnalyticsEvents();
  }, CAPTURE_RETRY_DELAY_MS);
}

function flushPendingAnalyticsEvents(): void {
  if (!client || pendingAnalyticsEvents.length === 0) {
    return;
  }
  if (pendingEventRetryTimer !== null) {
    window.clearTimeout(pendingEventRetryTimer);
    pendingEventRetryTimer = null;
  }

  const pendingBatch = pendingAnalyticsEvents.splice(0);
  for (const [index, pending] of pendingBatch.entries()) {
    if (deliverAnalyticsEvent(pending)) {
      continue;
    }

    pending.attempts += 1;
    if (pending.attempts <= MAX_CAPTURE_RETRIES) {
      pendingAnalyticsEvents.unshift(pending, ...pendingBatch.slice(index + 1));
      persistPendingAnalyticsEvents();
      schedulePendingEventRetry();
      return;
    }

    if (pending.onceKey) {
      pendingOnceKeys.delete(pending.onceKey);
    }
    reportAnalyticsDeliveryFailure('posthog_capture_retry_exhausted', {
      event: pending.event,
    });
  }

  persistPendingAnalyticsEvents();
}

function clearPendingAnalyticsEvents(): void {
  if (pendingEventRetryTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(pendingEventRetryTimer);
  }
  pendingEventRetryTimer = null;
  pendingAnalyticsEvents.length = 0;
  pendingOnceKeys.clear();
  persistPendingAnalyticsEvents();
}

/** A visitor who pressed Decline keeps the opaque id and nothing else. */
function hasDeclinedConsent(): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  return readConsentChoice(document.cookie) === 'denied';
}

/**
 * The person properties for an identify: only for an external account, and
 * never for a visitor who declined. Undefined keeps the id-only identify.
 */
function personProfileFor(
  identity: AnalyticsUserIdentity,
): Record<string, string> | undefined {
  const profile = identity.profile;
  if (!profile || identity.isInternal || hasDeclinedConsent()) {
    return undefined;
  }
  const properties: Record<string, string> = {};
  if (isPersonProfileValue('email', profile.email)) {
    properties.email = profile.email;
  }
  if (profile.name && isPersonProfileValue('name', profile.name)) {
    properties.name = profile.name.trim();
  }
  if (
    profile.organizationId &&
    isPersonProfileValue('organization_id', profile.organizationId)
  ) {
    properties.organization_id = profile.organizationId;
  }
  return Object.keys(properties).length > 0 ? properties : undefined;
}

function applyPendingIdentity(): void {
  if (!(client && pendingIdentity)) {
    return;
  }

  try {
    // `true` is $set; `false` is $set_once so it never overwrites the
    // `is_internal: true` the server sets for internal organizations.
    const profile = personProfileFor(pendingIdentity);
    client.identify(
      pendingIdentity.id,
      pendingIdentity.isInternal ? { is_internal: true } : profile,
      pendingIdentity.isInternal ? undefined : { is_internal: false },
    );
  } catch {
    // Best-effort identify. Must not block later organization/pageview apply.
  }
}

function applyPendingOrganization(): void {
  if (!client || pendingOrganizationId === undefined) {
    return;
  }

  try {
    if (pendingOrganizationId === null) {
      client.resetGroups();
      return;
    }

    client.group('organization', pendingOrganizationId);
  } catch {
    // Best-effort organization state.
  }
}

function applyPendingReset(): void {
  if (!client || !shouldResetAnalytics) {
    return;
  }

  shouldResetAnalytics = false;
  try {
    client.reset();
  } catch {
    // Best-effort reset.
  }
}

function applyPendingPageview(): void {
  if (!client || !pendingPageview) {
    return;
  }

  const pageview = pendingPageview;
  pendingPageview = null;
  if (pageview.key === lastCapturedPageviewKey) {
    return;
  }

  try {
    client.capture('$pageview', {
      $current_url: pageview.url,
      ...(pageview.app ? { app: pageview.app } : {}),
    });
    lastCapturedPageviewKey = pageview.key;
  } catch {
    // Best-effort pageview capture.
  }
}

function applyPendingAnonymousState(): void {
  if (!client || !shouldEnsureAnonymous) {
    return;
  }

  shouldEnsureAnonymous = false;
  try {
    if (client.get_property('$user_id')) {
      client.reset();
      return;
    }

    if (Object.keys(client.getGroups()).length > 0) {
      client.resetGroups();
    }
  } catch {
    // Best-effort anonymous-state reconciliation.
  }
}

/**
 * Bind the SDK and flush queued lifecycle instructions. Used as `loaded` so
 * reset/identify run before PostHog starts its request queue, and again after
 * `init()` so test doubles that skip `loaded` still apply pending state.
 */
function bindClientAndApplyPending(posthog: AnalyticsClient): void {
  client = posthog;
  applyPendingReset();
  applyPendingAnonymousState();
  applyPendingIdentity();
  applyPendingOrganization();
  applyPendingPageview();
  flushPendingAnalyticsEvents();
}

/**
 * How long the browser may keep deferring the SDK before we load it anyway.
 * Long enough to clear first paint and hydration on a slow phone, short enough
 * that a visitor who leaves quickly is still counted.
 */
const ANALYTICS_IDLE_TIMEOUT_MS = 3000;

/** Fallback delay for engines without `requestIdleCallback` (Safari). */
const ANALYTICS_IDLE_FALLBACK_MS = 1500;

interface IdleCapableWindow {
  requestIdleCallback?: (
    callback: () => void,
    options?: { timeout: number },
  ) => number;
}

/**
 * Defer analytics bootstrap past the work the visitor is actually waiting on.
 *
 * `instrumentation-client` runs as part of the initial client bundle, so an
 * eager `import('posthog-js')` puts the SDK request, its parse cost, and every
 * follow-up ingestion call inside the dependency graph Lighthouse simulates for
 * LCP. None of it is needed before the page is usable.
 */
function runWhenIdle(run: () => void): void {
  const requestIdle = (window as Window & IdleCapableWindow)
    .requestIdleCallback;

  if (typeof requestIdle === 'function') {
    requestIdle(run, { timeout: ANALYTICS_IDLE_TIMEOUT_MS });
    return;
  }

  window.setTimeout(run, ANALYTICS_IDLE_FALLBACK_MS);
}

/** Pull in `posthog-js` and start it with the product configuration. */
function loadAnalyticsSdk(): void {
  void import('posthog-js')
    .then(({ default: posthog }) => {
      posthog.init(POSTHOG_KEY as string, {
        api_host: POSTHOG_HOST,
        // Explicit, custom-event product analytics only. Autocapture is off so
        // no clicked element text (post titles, generated copy) can ever leak
        // into events, and session recording is off (a non-goal of #1178).
        autocapture: false,
        // Last-mile privacy scrub (issue #1178, FR8): reduce every outbound
        // event's URL-bearing properties to bounded route templates and drop
        // free-text keys. Required now that pageviews capture in-app navigation.
        before_send: scrubEventProperties,
        // Dead-click autocapture reads clicked element context, which the FR8
        // boundary keeps out of events anyway, and pulls a separate lazy bundle
        // from the PostHog asset CDN on first paint. Keep it off.
        capture_dead_clicks: false,
        // CrUX cannot see an authenticated product surface and cannot be split
        // by route, organization, or deploy, so field vitals have to come from
        // here. Network timing stays off: it reports per-resource URLs, which
        // sit outside the FR8 property boundary that before_send enforces.
        // Attribution stays off for the same reason: it attaches the LCP
        // element's URL (signed asset query strings included) and the
        // interaction target's selector, which can carry tenant-defined
        // workflow keys.
        capture_performance: {
          network_timing: false,
          web_vitals: true,
          web_vitals_attribution: false,
        },
        // Route components capture pageviews only after auth and organization
        // scope is synchronized. SDK history capture runs inside pushState,
        // before React can apply the destination tenant scope.
        capture_pageview: false,
        // Manual pageviews still need $pageleave so session/bounce duration
        // stays instrumented. The SDK default is `if_capture_pageview`, which
        // would stay off when capture_pageview is false.
        capture_pageleave: true,
        // Keep replay hard-off: $snapshot bypasses before_send property
        // scrubbing, so enabling it would break the FR8 privacy boundary.
        disable_session_recording: true,
        // Surveys render PostHog-authored copy from remote config and load
        // surveys.js plus its bundled preact runtime. We do not run surveys.
        disable_surveys: true,
        // Apply queued logout/anonymous/identify before the SDK request queue
        // and remote-config fetch can run as a persisted identity.
        loaded: bindClientAndApplyPending,
        // Only build person profiles once a user is identified — keeps
        // anonymous, self-serve traffic out of person-based billing/analytics.
        on_request_error: reportPostHogRequestFailure,
        person_profiles: 'identified_only',
      });
      // Test doubles often skip `loaded`. Real posthog-js already bound above.
      if (!client) {
        bindClientAndApplyPending(posthog);
      }
    })
    .catch(() => {
      reportAnalyticsDeliveryFailure('posthog_init_failed');
    });
}

/**
 * Initialise the PostHog client once, only when analytics is enabled. Safe to
 * call on every app boot: it no-ops on the server, when disabled, or when
 * already initialised. Never awaited by callers — initialisation is best-effort.
 */
export function initAnalytics(): void {
  if (typeof window === 'undefined') {
    return;
  }
  if (hasInitStarted || !isAnalyticsEnabled()) {
    return;
  }
  hasInitStarted = true;
  hydratePendingAnalyticsEvents();

  runWhenIdle(loadAnalyticsSdk);
}

/**
 * Identify the authenticated account for product analytics.
 * The canonical user id and an internal-account boolean always go. For an
 * external account whose visitor has not declined consent, the signup email,
 * name and organization id also go as person properties (#12105), so the people
 * who created an account can be followed up. Internal accounts and visitors who
 * declined stay id-only.
 */
export function identifyAnalyticsUser(identity: AnalyticsUserIdentity): void {
  if (!identity.id) {
    return;
  }

  pendingIdentity = identity;
  applyPendingIdentity();
}

/**
 * Events a Google Ads campaign can count as a conversion in GTM. The data
 * layer gets the event name and its bounded flags, never an identity.
 */
function pushGoogleAdsConversion(
  event: AnalyticsEvent,
  properties: AnalyticsEventProperties[AnalyticsEvent],
): void {
  if (
    event !== ANALYTICS_EVENTS.SIGNUP_COMPLETED &&
    event !== ANALYTICS_EVENTS.CHECKOUT_COMPLETED
  ) {
    return;
  }

  const { checkoutKind, hasPlanIntent } = properties as {
    checkoutKind?: string;
    hasPlanIntent?: boolean;
  };
  pushGoogleTagManagerEvent(event, { checkoutKind, hasPlanIntent });
}

/**
 * Capture a typed product-analytics event. Cloud calls made before the deferred
 * SDK bootstrap completes are persisted in a bounded session queue so redirects
 * cannot erase the funnel. Community, Desktop, and server calls remain no-ops.
 * Property shapes are enforced by {@link AnalyticsEventProperties}; the same
 * recursive privacy scrub used by `before_send` is also applied before storage.
 */
export function captureAnalyticsEvent<E extends AnalyticsEvent>(
  event: E,
  properties: AnalyticsEventProperties[E],
): void {
  if (typeof window === 'undefined' || !isAnalyticsEnabled()) {
    return;
  }

  hydratePendingAnalyticsEvents();
  const pending = createPendingAnalyticsEvent(event, properties);
  if (
    pending.onceKey &&
    (pendingOnceKeys.has(pending.onceKey) || hasCapturedOnce(pending.onceKey))
  ) {
    return;
  }

  pushGoogleAdsConversion(event, pending.properties);

  if (!client) {
    enqueuePendingAnalyticsEvent(pending);
    maybeCaptureBrandOsFirstGeneration(event);
    return;
  }

  if (!deliverAnalyticsEvent(pending)) {
    pending.attempts += 1;
    enqueuePendingAnalyticsEvent(pending);
    schedulePendingEventRetry();
  }
  maybeCaptureBrandOsFirstGeneration(event);
}

function maybeCaptureBrandOsFirstGeneration(event: AnalyticsEvent): void {
  if (
    event !== ANALYTICS_EVENTS.GENERATION_STARTED ||
    !hasAcceptedBrandOsDraft() ||
    !claimBrandOsFunnelStage('first_generation')
  ) {
    return;
  }
  captureAnalyticsEvent(ANALYTICS_EVENTS.BRAND_OS_FIRST_GENERATION, {
    source: 'public_preview',
  });
}

export function captureBrandOsFunnelStage(stage: BrandOsFunnelStage): void {
  if (!claimBrandOsFunnelStage(stage)) {
    return;
  }
  if (stage === 'draft_accepted') {
    markBrandOsDraftAccepted();
  }
  const event =
    stage === 'draft_saved'
      ? ANALYTICS_EVENTS.BRAND_OS_DRAFT_SAVED
      : stage === 'draft_accepted'
        ? ANALYTICS_EVENTS.BRAND_OS_DRAFT_ACCEPTED
        : ANALYTICS_EVENTS.BRAND_OS_FIRST_GENERATION;
  captureAnalyticsEvent(event, { source: 'public_preview' });
}

/** Capture the current route after identity and tenant scope are synchronized. */
export function captureAnalyticsPageview(
  pageviewKey?: string,
  properties: AnalyticsPageviewProperties = {},
): void {
  if (typeof window === 'undefined') {
    return;
  }

  pendingPageview = {
    app: properties.app,
    key: pageviewKey ?? window.location.href,
    url: window.location.href,
  };
  applyPendingPageview();
}

/**
 * Associate subsequent events with an organization group. Called from the
 * authenticated shell once an org id is known. No PII — the id is an opaque
 * identifier the client already holds.
 */
export function identifyAnalyticsOrganization(organizationId: string): void {
  if (!organizationId) {
    return;
  }

  pendingOrganizationId = organizationId;
  applyPendingOrganization();
}

/** Clear persisted account scope without rotating an existing anonymous id. */
export function ensureAnalyticsAnonymous(): void {
  pendingIdentity = null;
  pendingOrganizationId = undefined;
  pendingPageview = null;
  clearPendingAnalyticsEvents();
  shouldEnsureAnonymous = true;
  applyPendingAnonymousState();
}

/** Clear organization attribution while preserving the authenticated person. */
export function clearAnalyticsOrganization(): void {
  pendingOrganizationId = null;
  applyPendingOrganization();
}

/** Clear the current user/group association (e.g. on sign-out). */
export function resetAnalytics(): void {
  pendingIdentity = null;
  pendingOrganizationId = undefined;
  lastCapturedPageviewKey = null;
  pendingPageview = null;
  clearPendingAnalyticsEvents();
  shouldEnsureAnonymous = false;
  shouldResetAnalytics = true;
  applyPendingReset();
}

/** Test-only hook to reset module singleton state between cases. */
export function __resetAnalyticsForTests(): void {
  clearPendingAnalyticsEvents();
  client = null;
  hasInitStarted = false;
  hasHydratedPendingEvents = false;
  lastCapturedPageviewKey = null;
  pendingIdentity = null;
  pendingOrganizationId = undefined;
  pendingPageview = null;
  shouldEnsureAnonymous = false;
  shouldResetAnalytics = false;
  capturedOnceKeys.clear();
}
