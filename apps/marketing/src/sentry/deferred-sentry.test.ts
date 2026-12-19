import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  init: vi.fn(),
}));

vi.mock('@sentry/nextjs', () => sentry);

import { holdSentryReport } from '@services/core/sentry-held-reports';
import { initDeferredSentry } from './deferred-sentry';

let runIdle: () => void = () => {};

beforeEach(() => {
  vi.stubGlobal('requestIdleCallback', (callback: () => void): number => {
    runIdle = callback;
    return 1;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  runIdle = () => {};
});

describe('initDeferredSentry', () => {
  it('waits for idle before loading the SDK', async () => {
    initDeferredSentry({ dsn: 'https://key@sentry.test/1' });

    expect(sentry.init).not.toHaveBeenCalled();

    runIdle();
    await vi.waitFor(() =>
      expect(sentry.init).toHaveBeenCalledWith({
        dsn: 'https://key@sentry.test/1',
      }),
    );
  });

  it('reports errors thrown before the SDK loaded, then stops holding them', async () => {
    initDeferredSentry({});
    const boot = new Error('boot failure');

    window.dispatchEvent(new ErrorEvent('error', { error: boot }));
    window.dispatchEvent(
      Object.assign(new Event('unhandledrejection'), { reason: 'rejected' }),
    );

    runIdle();
    await vi.waitFor(() =>
      expect(sentry.captureException).toHaveBeenCalledTimes(2),
    );
    expect(sentry.captureException).toHaveBeenCalledWith(boot, {
      tags: { captured_before_sdk: 'true' },
    });
    expect(sentry.captureException).toHaveBeenCalledWith('rejected', {
      tags: { captured_before_sdk: 'true' },
    });

    // Sentry's own handlers own everything after init.
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('late') }));
    expect(sentry.captureException).toHaveBeenCalledTimes(2);
  });

  it('ignores resource load failures, which are not script errors', async () => {
    initDeferredSentry({});

    window.dispatchEvent(new Event('error'));

    runIdle();
    await vi.waitFor(() => expect(sentry.init).toHaveBeenCalled());
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  // Sentry shows this script as `app://browser_declutter`, but only after the
  // SDK has rewritten the in-app browser's own scheme.
  it.each(['app', 'iabjs', 'fb-iab'])(
    'ignores early errors from the in-app browser script at %s://browser_declutter',
    async (scheme) => {
      initDeferredSentry({});

      window.dispatchEvent(
        new ErrorEvent('error', {
          error: new SyntaxError('Unexpected end of input'),
          filename: `${scheme}://browser_declutter`,
        }),
      );

      runIdle();
      await vi.waitFor(() => expect(sentry.init).toHaveBeenCalled());
      expect(sentry.captureException).not.toHaveBeenCalled();
    },
  );

  const siteScript = `${window.location.origin}/_next/static/chunks/browser_declutter.js`;

  it('reports an early error from a site script with its path, line and column', async () => {
    initDeferredSentry({});
    const error = new SyntaxError('Unexpected end of input');
    const { stack } = error;

    window.dispatchEvent(
      new ErrorEvent('error', {
        colno: 40,
        error,
        filename: `${siteScript}?dpl=secret#secret`,
        lineno: 37,
      }),
    );

    runIdle();
    await vi.waitFor(() =>
      expect(sentry.captureException.mock.calls).toEqual([
        [
          error,
          {
            contexts: {
              early_error: {
                colno: 40,
                filename: '/_next/static/chunks/browser_declutter.js',
                lineno: 37,
              },
            },
            tags: { captured_before_sdk: 'true' },
          },
        ],
      ]),
    );
    expect(error.stack).toBe(stack);
  });

  it('points an early error without an Error object at the script that raised it', async () => {
    initDeferredSentry({});

    window.dispatchEvent(
      new ErrorEvent('error', {
        colno: 40,
        filename: `${siteScript}?dpl=secret#secret`,
        lineno: 37,
        message: 'Uncaught SyntaxError: Unexpected end of input',
      }),
    );

    runIdle();
    await vi.waitFor(() =>
      expect(sentry.captureException).toHaveBeenCalledTimes(1),
    );
    const [error, context] = sentry.captureException.mock.calls[0] ?? [];
    expect(error).toMatchObject({
      message: 'Uncaught SyntaxError: Unexpected end of input',
      stack: `Error: Uncaught SyntaxError: Unexpected end of input\n    at ${siteScript}:37:40`,
    });
    expect(context.contexts.early_error).toEqual({
      colno: 40,
      filename: '/_next/static/chunks/browser_declutter.js',
      lineno: 37,
    });
  });

  it.each([
    ['another site', 'https://ads.test/_next/static/chunks/ad.js?user=secret'],
    ['an in-app browser', 'iabjs://another_script'],
    ['a private page', `${window.location.origin}/@ada/invite/secret`],
    [
      'a private page reached through an asset path',
      `${window.location.origin}/_next/static/../../@ada/invite/secret.js`,
    ],
    ['a malformed address', 'http://'],
    ['no address', ''],
  ])(
    'reports an early error from %s without its location',
    async (_source, filename) => {
      initDeferredSentry({});
      const withStack = new SyntaxError('Unexpected end of input');

      window.dispatchEvent(
        new ErrorEvent('error', {
          colno: 40,
          error: withStack,
          filename,
          lineno: 37,
        }),
      );
      window.dispatchEvent(
        new ErrorEvent('error', {
          colno: 40,
          filename,
          lineno: 37,
          message: 'Script error.',
        }),
      );

      runIdle();
      await vi.waitFor(() =>
        expect(sentry.captureException).toHaveBeenCalledTimes(2),
      );
      const [first, second] = sentry.captureException.mock.calls;
      expect(first).toEqual([
        withStack,
        { tags: { captured_before_sdk: 'true' } },
      ]);
      expect(second?.[1]).toEqual({ tags: { captured_before_sdk: 'true' } });
      // Without a known source the stack must not blame this listener instead.
      expect(second?.[0].stack).toBe('Error: Script error.');
    },
  );

  // A render error caught by a boundary never reaches the window listeners; the
  // logger holds it until the SDK has a client.
  it('replays reports the logger held before the SDK started', async () => {
    const renderError = new Error('Render failed');
    holdSentryReport({
      context: { level: 'error', tags: { errorBoundary: 'true' } },
      error: renderError,
      kind: 'exception',
    });
    holdSentryReport({
      context: { level: 'warning' },
      kind: 'message',
      message: 'Slow boot',
    });

    initDeferredSentry({});
    runIdle();

    await vi.waitFor(() =>
      expect(sentry.captureException).toHaveBeenCalledWith(renderError, {
        level: 'error',
        tags: { errorBoundary: 'true' },
      }),
    );
    expect(sentry.captureMessage).toHaveBeenCalledWith('Slow boot', {
      level: 'warning',
    });
    expect(sentry.init.mock.invocationCallOrder[0]).toBeLessThan(
      sentry.captureException.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('holds at most ten early errors', async () => {
    initDeferredSentry({});

    for (let index = 0; index < 15; index += 1) {
      window.dispatchEvent(
        new ErrorEvent('error', { error: new Error(`boot ${index}`) }),
      );
    }

    runIdle();
    await vi.waitFor(() =>
      expect(sentry.captureException).toHaveBeenCalledTimes(10),
    );
  });
});
