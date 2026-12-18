// Must stay the first import: it sets zod's jitless flag before any module
// that builds a schema runs. See the file for why.
import '@/lib/security/zod-jitless';
import { type captureRouterTransitionStart, init } from '@sentry/nextjs';
import { initAnalytics } from '@/lib/analytics';
import {
  dispatchNavigationStart,
  toNavigationType,
} from '@/lib/navigation/navigation-events';
import { dropUnhandledJsonApiObjectRejection } from '@/lib/sentry/drop-json-api-object-rejection';
import { recordHydrationEntryContext } from '@/lib/sentry/hydration-entry-context';
import { tagHydrationErrorDetail } from '@/lib/sentry/tag-hydration-error-detail';

init({
  beforeSend(event, hint) {
    const kept = dropUnhandledJsonApiObjectRejection(event, hint);

    return kept ? tagHydrationErrorDetail(kept) : kept;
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

  // Browser-extension noise injected into the page (content scripts calling
  // chrome.runtime APIs against stale tab/worker contexts) — not our code.
  ignoreErrors: [
    /runtime\.sendMessage/i,
    /Extension context invalidated/i,
    /Could not establish connection\. Receiving end does not exist/i,
    /Failed to register a ServiceWorker/i,
    /serwist\/sw\.js/i,
    // Unhandled rejection thrown by an extension's inpage.js
    // (postMessageToContentScript → FunctionCallError); no app frames.
    /func sseError not found/i,
    // Third-party ad/tracker requests blocked by privacy tools or ad blockers.
    /(?:Failed to fetch|Load failed|NetworkError).*doubleclick\.net/i,
  ],

  replaysOnErrorSampleRate: 1.0,

  // The studio is a heavy, long-lived editor surface — session replay on
  // every session is disproportionate overhead. Error-triggered replay only.
  replaysSessionSampleRate: 0,

  // Sentry is used for error reporting only; performance spans are disabled.
  tracesSampleRate: 0,
});

recordHydrationEntryContext();

const IDLE_DEFER_TIMEOUT_MS = 5000;
const IDLE_DEFER_FALLBACK_MS = 2000;

/**
 * Without a DSN Sentry has nowhere to send a replay (Community builds, the
 * Playwright build), yet rrweb would still serialise every DOM mutation into
 * its buffer: ~23 ms of main-thread work inside a single route commit in a CPU
 * profile of the 150 ms click-to-commit navigation the specs budget.
 */
const RECORDS_ERROR_REPLAY = Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN);

/**
 * Error replay (rrweb) and the periodic heap watchdog are not needed before
 * first paint or hydration, so load and start both once the page is idle.
 */
function attachDeferredTelemetryWhenIdle(): void {
  if (typeof window === 'undefined') {
    return;
  }

  const attach = () => {
    if (RECORDS_ERROR_REPLAY) {
      void import('@sentry/nextjs').then(
        ({ addIntegration, replayIntegration }) => {
          addIntegration(
            replayIntegration({ maskAllInputs: true, maskAllText: true }),
          );
        },
      );
    }
    void import('@/lib/sentry/heap-watchdog').then(({ startHeapWatchdog }) => {
      startHeapWatchdog();
    });
  };

  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(attach, { timeout: IDLE_DEFER_TIMEOUT_MS });
    return;
  }

  window.setTimeout(attach, IDLE_DEFER_FALLBACK_MS);
}

attachDeferredTelemetryWhenIdle();

// Product analytics (Genfeed Cloud only). No-ops — and never loads posthog-js —
// in self-hosted or desktop builds. See src/lib/analytics/posthog-client.ts.
initAnalytics();

/**
 * The only hook that sees every router transition (Link clicks, router.push
 * and replace, back/forward). The app shell's NavigationProgress arms on the
 * event so a slow navigation is acknowledged right away instead of looking
 * like an ignored click. Performance tracing is disabled (`tracesSampleRate: 0`),
 * so Sentry's router span helper is not pulled onto the critical path.
 */
export function onRouterTransitionStart(
  ...args: Parameters<typeof captureRouterTransitionStart>
): void {
  const [url, navigationType] = args;
  dispatchNavigationStart({
    navigationType: toNavigationType(navigationType),
    url: String(url),
  });
}
