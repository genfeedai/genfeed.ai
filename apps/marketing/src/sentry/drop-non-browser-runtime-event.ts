interface DroppableSentryFrame {
  readonly abs_path?: string;
  readonly filename?: string;
}

interface DroppableSentryExceptionValue {
  readonly stacktrace?: {
    readonly frames?: DroppableSentryFrame[];
  };
  readonly type?: string;
  readonly value?: string;
}

interface DroppableSentryEvent {
  exception?: {
    values?: DroppableSentryExceptionValue[];
  };
}

/**
 * Frames that only exist in headless scraping runtimes (Deno-core based
 * crawlers such as Obscura), in-app browser injected scripts (Facebook
 * Android `browser_declutter`) or the page script a wallet extension
 * such as MetaMask injects (`scripts/inpage.js`), never in our site bundle.
 *
 * Match the original URL as well as Sentry's: the SDK rewrites the origin to
 * `app://`, and Android WebView treats `custom-scheme://` as the origin, but
 * errors held before the SDK loads still carry the browser's own URL.
 */
const NON_BROWSER_RUNTIME_FRAME =
  /^(ext:core\/|<obscura:|[a-z][a-z\d+.-]*:\/\/browser_declutter\b|(?:app:\/\/|[a-z-]+-extension:\/\/[^/]+)\/scripts\/inpage\.js$)/;

/**
 * Third-party ad/tracker network failures (e.g. `ad.doubleclick.net` blocked
 * by browser privacy controls or ad blockers) and third-party ad-wrapper
 * frames that are outside our control.
 */
const THIRD_PARTY_AD_FETCH_ERROR =
  /(?:Failed to fetch|Load failed|NetworkError).*doubleclick\.net/i;
const THIRD_PARTY_AD_FRAME = /(?:doubleclick\.net|frame_ant\/frame_ant\.js)/i;

export function isNonBrowserRuntimeFilename(
  filename: string | undefined,
): boolean {
  return (
    typeof filename === 'string' && NON_BROWSER_RUNTIME_FRAME.test(filename)
  );
}

function isNonBrowserRuntimeFrame(frame: DroppableSentryFrame): boolean {
  return [frame.filename, frame.abs_path].some(isNonBrowserRuntimeFilename);
}

function isThirdPartyAdFetchException(
  value: DroppableSentryExceptionValue,
): boolean {
  if (
    typeof value.value === 'string' &&
    THIRD_PARTY_AD_FETCH_ERROR.test(value.value)
  ) {
    return true;
  }

  return (value.stacktrace?.frames ?? []).some((frame) =>
    [frame.filename, frame.abs_path].some(
      (path) => typeof path === 'string' && THIRD_PARTY_AD_FRAME.test(path),
    ),
  );
}

/**
 * Drop errors raised while a headless crawler, in-app browser or extension
 * injected script, or blocked third-party ad/tracker executes outside our page bundle.
 */
export function dropNonBrowserRuntimeEvent<TEvent extends DroppableSentryEvent>(
  event: TEvent,
): TEvent | null {
  const values = event.exception?.values ?? [];
  const shouldDrop = values.some(
    (value) =>
      (value.stacktrace?.frames ?? []).some(isNonBrowserRuntimeFrame) ||
      isThirdPartyAdFetchException(value),
  );

  return shouldDrop ? null : event;
}
