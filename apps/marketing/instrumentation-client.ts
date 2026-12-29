import { hasPrivatePath } from '@genfeedai/helpers/security/private-path.helper';
import { initWebsiteAnalytics } from './src/analytics/posthog-client';
import { initSignupAttribution } from './src/analytics/signup-attribution';
import { initDeferredSentry } from './src/sentry/deferred-sentry';
import { dropNonBrowserRuntimeEvent } from './src/sentry/drop-non-browser-runtime-event';
import { stripPrivatePaths } from './src/sentry/strip-private-paths';

// Error reporting starts once the page is idle; see deferred-sentry.ts.
initDeferredSentry({
  beforeBreadcrumb(crumb) {
    if (hasPrivatePath(window.location.pathname)) return null;
    const { from, to, url } = crumb.data ?? {};
    if (
      [from, to, url].some(
        (value) => typeof value === 'string' && hasPrivatePath(value),
      )
    )
      return null;
    return crumb;
  },
  beforeSend(event) {
    if (
      hasPrivatePath(window.location.pathname) ||
      hasPrivatePath(event.request?.url ?? '')
    )
      return null;
    return dropNonBrowserRuntimeEvent(stripPrivatePaths(event));
  },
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
  debug: false,
  denyUrls: [/doubleclick\.net/i, /frame_ant\/frame_ant\.js/i],
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  enabled: process.env.NODE_ENV !== 'development',
  environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT,

  // Browser-extension and third-party ad/tracker noise injected into the page
  // (stale extension contexts, blocked doubleclick requests) — not our code.
  ignoreErrors: [
    /runtime\.sendMessage/i,
    /Extension context invalidated/i,
    /Could not establish connection\. Receiving end does not exist/i,
    /(?:Failed to fetch|Load failed|NetworkError).*doubleclick\.net/i,
  ],

  // No Session Replay on the marketing site. `replayIntegration` is referenced
  // at module scope, so its rrweb recorder lands in the first client chunk that
  // `instrumentation-client` pulls in — bytes every visitor parses before the
  // hero paints, and the largest single removable item on this page's critical
  // path. Across a handful of static, server-rendered marketing pages a replay
  // adds little over the stack trace and breadcrumbs Sentry already sends.
  // The studio keeps error-triggered replay (`apps/web/instrumentation-client.ts`),
  // where reproducing an editor bug genuinely needs the session.

  // Sentry is used for error reporting only; performance spans are disabled.
  tracesSampleRate: 0,
});

// PostHog is the single tracker on the marketing site — cookieless, anonymous
// pageviews + CTA conversions. No-ops (and never loads posthog-js) when no
// build-time key is present. See src/analytics/posthog-client.ts.
initWebsiteAnalytics();

// In-memory first-touch source forwarded onto app sign-up links, so a signup
// can be traced to where the visitor came from. Stores nothing on the device.
// See src/analytics/signup-attribution.ts.
initSignupAttribution();

// No `onRouterTransitionStart` export: it only records navigation spans, and
// performance tracing is off (`tracesSampleRate: 0`).
