import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  init: vi.fn(),
  initSignupAttribution: vi.fn(),
  initWebsiteAnalytics: vi.fn(),
}));

vi.mock('@sentry/nextjs', () => ({
  captureException: vi.fn(),
  init: mocks.init,
}));

vi.mock('./src/analytics/posthog-client', () => ({
  initWebsiteAnalytics: mocks.initWebsiteAnalytics,
}));

vi.mock('./src/analytics/signup-attribution', () => ({
  initSignupAttribution: mocks.initSignupAttribution,
}));

describe('website Sentry instrumentation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    vi.stubGlobal('requestIdleCallback', (callback: () => void): number => {
      callback();
      return 1;
    });
  });

  afterEach(() => {
    window.history.replaceState({}, '', '/');
    vi.unstubAllGlobals();
  });

  it('drops error reports on private film orders', async () => {
    await import('./instrumentation-client');
    await vi.waitFor(() => expect(mocks.init).toHaveBeenCalled());
    const { beforeSend, beforeBreadcrumb } = mocks.init.mock.calls[0][0];
    window.history.replaceState({}, '', '/de/christmas/film/private-order');
    expect(beforeSend({ message: 'Video failed' })).toBeNull();
    window.history.replaceState({}, '', '/christmas');
    expect(
      beforeBreadcrumb({ data: { from: '/christmas/photos/private-order' } }),
    ).toBeNull();
    expect(
      beforeSend({ request: { url: '/christmas/thanks?session_id=private' } }),
    ).toBeNull();
    expect(beforeBreadcrumb({ data: { from: '/christmas' } })).toBeTruthy();
  });

  it('reports an error on a public page without the private page before it', async () => {
    await import('./instrumentation-client');
    await vi.waitFor(() => expect(mocks.init).toHaveBeenCalled());
    const { beforeSend } = mocks.init.mock.calls[0][0];

    expect(
      beforeSend({
        message: 'Video failed',
        request: {
          headers: {
            Referer: 'https://genfeed.ai/u/acme/invite/key',
            'User-Agent': 'Test',
          },
          url: 'https://genfeed.ai/pricing',
        },
      }),
    ).toEqual({
      message: 'Video failed',
      request: {
        headers: { 'User-Agent': 'Test' },
        url: 'https://genfeed.ai/pricing',
      },
    });
  });

  it('filters third-party doubleclick fetch noise via ignoreErrors, denyUrls, and beforeSend', async () => {
    await import('./instrumentation-client');
    await vi.waitFor(() => expect(mocks.init).toHaveBeenCalled());
    const { beforeSend, denyUrls, ignoreErrors } = mocks.init.mock.calls[0][0];

    expect(
      ignoreErrors.some(
        (pattern: RegExp) =>
          pattern instanceof RegExp &&
          pattern.test('TypeError: Failed to fetch (ad.doubleclick.net)'),
      ),
    ).toBe(true);
    expect(
      denyUrls.some(
        (pattern: RegExp) =>
          pattern instanceof RegExp &&
          pattern.test('https://ad.doubleclick.net/ddm/activity'),
      ),
    ).toBe(true);
    expect(
      beforeSend({
        exception: {
          values: [
            {
              type: 'TypeError',
              value: 'Failed to fetch (ad.doubleclick.net)',
            },
          ],
        },
      }),
    ).toBeNull();
  });

  it('keeps error reporting and disables performance tracing', async () => {
    await import('./instrumentation-client');

    await vi.waitFor(() =>
      expect(mocks.init).toHaveBeenCalledWith(
        expect.objectContaining({
          dataCollection: {
            cookies: false,
            databaseQueryData: false,
            genAI: { inputs: false, outputs: false },
            graphQL: { document: false, variables: false },
            httpBodies: [],
            httpHeaders: {
              request: {
                deny: ['forwarded', '-ip', 'remote-', 'via', '-user'],
              },
              response: {
                deny: ['forwarded', '-ip', 'remote-', 'via', '-user'],
              },
            },
            queues: false,
            urlQueryParams: {
              deny: ['forwarded', '-ip', 'remote-', 'via', '-user'],
            },
            userInfo: false,
          },
          tracesSampleRate: 0,
        }),
      ),
    );
    expect(mocks.initWebsiteAnalytics).toHaveBeenCalledTimes(1);
    expect(mocks.initSignupAttribution).toHaveBeenCalledTimes(1);
  });

  // The SDK is ~75 KB gzip; it must not be part of the first-load bundle.
  it('never imports the Sentry SDK statically', () => {
    const source = readFileSync(
      join(process.cwd(), 'instrumentation-client.ts'),
      'utf8',
    );

    expect(source).not.toMatch(/^import[^;]*'@sentry\/nextjs'/m);
  });
});
