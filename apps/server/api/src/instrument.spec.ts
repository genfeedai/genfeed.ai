import type { ErrorEvent, NodeOptions } from '@sentry/nestjs';

const { init } = vi.hoisted(() => ({ init: vi.fn() }));

vi.mock('@sentry/nestjs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/nestjs')>()),
  init,
}));

vi.mock('@libs/tracing/span-request-context', () => ({
  continueIncomingTraceparent: vi.fn(),
  registerSpanRequestContext: vi.fn(),
}));

describe('API error reports', () => {
  let beforeSend: NonNullable<NodeOptions['beforeSend']>;

  beforeAll(async () => {
    vi.stubEnv('SENTRY_DSN', 'https://key@sentry.test/1');
    vi.stubEnv('SENTRY_ENABLED', 'true');
    await import('./instrument');
    beforeSend = init.mock.calls[0]?.[0].beforeSend;
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  function report(url: string) {
    const event: ErrorEvent = { request: { url }, type: undefined };
    return beforeSend(event, {});
  }

  it('reports a failed order request without the key in its address', () => {
    expect(
      report('https://api.test/v1/public/events/orders/abc-DEF_ghi/claim'),
    ).toMatchObject({
      request: {
        url: 'https://api.test/v1/public/events/orders/[REDACTED]/claim',
      },
    });
  });

  it('drops scanner probes', () => {
    expect(report('https://api.test/wp-admin/setup')).toBeNull();
  });
});
