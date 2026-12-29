import { CredentialRefreshAttemptFailedError } from '@workers/crons/credentials/credential-refresh-attempt-failed.error';
import { workerSentryBeforeSend } from '@workers/monitoring/worker-sentry-before-send';

const send = (originalException: unknown) =>
  workerSentryBeforeSend({ type: undefined }, { originalException });

describe('workerSentryBeforeSend', () => {
  it('drops a refresh attempt the refresh service already logged', () => {
    const attempt = new CredentialRefreshAttemptFailedError(
      'GOOGLE_ADS',
      new Error('connect ETIMEDOUT'),
    );

    expect(send(attempt)).toBeNull();
  });

  it('still sends the same connect failure from any other job', () => {
    const failure = Object.assign(new Error('connect ETIMEDOUT'), {
      code: 'ETIMEDOUT',
    });

    expect(send(failure)).toEqual({ type: undefined });
  });

  it('drops an expected publish refusal', () => {
    expect(
      send(
        new Error(
          'Nodes failed: claim-publish: Publish approval is not queued.',
        ),
      ),
    ).toBeNull();
  });

  it('groups a failed workflow node by node and cause', () => {
    expect(send(new Error('Nodes failed: transcribe: no audio'))).toEqual({
      fingerprint: ['workflow-node-failed', 'transcribe', 'no audio'],
      type: undefined,
    });
  });
});
