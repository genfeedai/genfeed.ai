import type { NodeOptions } from '@sentry/nestjs';

const { init } = vi.hoisted(() => ({ init: vi.fn() }));

vi.mock('@sentry/nestjs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/nestjs')>()),
  init,
}));

describe('workers error reports', () => {
  let beforeSend: NonNullable<NodeOptions['beforeSend']>;
  let RefreshAttemptFailed: typeof import('@workers/crons/credentials/credential-refresh-attempt-failed.error').CredentialRefreshAttemptFailedError;

  beforeAll(async () => {
    vi.stubEnv('SENTRY_DSN', 'https://key@sentry.test/1');
    vi.stubEnv('SENTRY_ENABLED', 'true');
    ({ CredentialRefreshAttemptFailedError: RefreshAttemptFailed } =
      await import(
        '@workers/crons/credentials/credential-refresh-attempt-failed.error'
      ));
    await import('./instrument');
    beforeSend = init.mock.calls[0]?.[0].beforeSend;
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  const unreachable = new Error('connect ETIMEDOUT');

  it('does not send a refresh attempt the refresh service already logged', () => {
    const attempt = new RefreshAttemptFailed('GOOGLE_ADS', unreachable);

    expect(
      beforeSend({ type: undefined }, { originalException: attempt }),
    ).toBeNull();
  });

  it('sends the same connect failure from any other job', () => {
    expect(
      beforeSend({ type: undefined }, { originalException: unreachable }),
    ).toEqual({ type: undefined });
  });
});
