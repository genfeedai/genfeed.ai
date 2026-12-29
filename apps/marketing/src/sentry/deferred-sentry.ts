import type { BrowserOptions } from '@sentry/nextjs';
import { takeHeldSentryReports } from '@services/core/sentry-held-reports';
import { runWhenIdle } from '../analytics/run-when-idle';
import { isNonBrowserRuntimeFilename } from './drop-non-browser-runtime-event';

/** Where Next.js serves our built scripts; nothing under it is private. */
const SITE_SCRIPT_PATH = /^\/_next\/static\/.+\.js$/;

/** Enough to see what broke during boot without flooding a crash loop. */
const MAX_EARLY_ERRORS = 10;

interface EarlyError {
  readonly error: unknown;
  /**
   * Where in our own scripts the browser says it was thrown; a syntax error has
   * no stack.
   */
  readonly location?: {
    readonly colno: number;
    readonly filename: string;
    readonly lineno: number;
  };
}

/**
 * The address of one of our built scripts, without its query or fragment. Any
 * other address, such as a page URL or an outside script, can carry private
 * data, so it is never reported.
 */
function readSiteScriptUrl(filename: string): URL | undefined {
  try {
    const { origin, pathname } = new URL(filename);
    return origin === window.location.origin && SITE_SCRIPT_PATH.test(pathname)
      ? new URL(pathname, origin)
      : undefined;
  } catch {
    return undefined;
  }
}

function toEarlyError(event: ErrorEvent): EarlyError {
  const { colno, lineno } = event;
  const script = readSiteScriptUrl(event.filename);
  let error: unknown = event.error;

  if (error === null || error === undefined) {
    // The browser gave only a message. A new Error's stack would blame this
    // listener, so point it at the script that failed, or at nothing.
    const stackless = new Error(event.message);
    stackless.stack = `${stackless}${script ? `\n    at ${script.href}:${lineno}:${colno}` : ''}`;
    error = stackless;
  }

  return {
    error,
    ...(script && { location: { colno, filename: script.pathname, lineno } }),
  };
}

/**
 * Start browser error reporting without putting the Sentry SDK on the critical
 * path.
 *
 * The SDK is ~75 KB gzip, about a quarter of every marketing page's first-load
 * JavaScript. It now loads once the page is idle. Nothing raised before then is
 * lost: uncaught errors and rejections are held by two plain listeners, reports
 * logged through the logger (error boundaries) are held by the logger, and both
 * are sent as soon as the SDK is up.
 */
export function initDeferredSentry(options: BrowserOptions): void {
  const earlyErrors: EarlyError[] = [];
  const earlyListeners = new AbortController();

  const hold = (early: EarlyError) => {
    if (earlyErrors.length < MAX_EARLY_ERRORS) {
      earlyErrors.push(early);
    }
  };

  window.addEventListener(
    'error',
    (event) => {
      // Resource load failures (an <img> 404) are plain Events, not script
      // errors; Sentry's own handler ignores them too.
      if (event instanceof ErrorEvent) {
        if (isNonBrowserRuntimeFilename(event.filename)) {
          return;
        }
        hold(toEarlyError(event));
      }
    },
    { signal: earlyListeners.signal },
  );
  window.addEventListener(
    'unhandledrejection',
    (event) => hold({ error: event.reason }),
    {
      signal: earlyListeners.signal,
    },
  );

  runWhenIdle(() => {
    void import('@sentry/nextjs')
      .then((Sentry) => {
        Sentry.init(options);
        earlyListeners.abort();

        for (const { error, location } of earlyErrors.splice(0)) {
          Sentry.captureException(error, {
            ...(location && { contexts: { early_error: location } }),
            tags: { captured_before_sdk: 'true' },
          });
        }

        // Reports the logger raised before the client existed, such as a
        // render error an error boundary caught during boot.
        for (const report of takeHeldSentryReports()) {
          if (report.kind === 'exception') {
            Sentry.captureException(report.error, report.context);
          } else {
            Sentry.captureMessage(report.message, report.context);
          }
        }
      })
      .catch(() => {
        // The SDK chunk failed to load (offline, blocked). Stop holding errors
        // nobody will send.
        earlyListeners.abort();
      });
  });
}
