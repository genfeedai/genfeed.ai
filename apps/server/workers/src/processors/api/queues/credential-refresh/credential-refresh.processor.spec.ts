import type { CronCredentialsService } from '@workers/crons/credentials/cron.credentials.service';
import { CredentialRefreshProcessor } from '@workers/processors/api/queues/credential-refresh/credential-refresh.processor';
import type { Job } from 'bullmq';

function job(attemptsMade: number): Job<{ credentialId: string }> {
  return {
    attemptsMade,
    data: { credentialId: 'cred-1' },
    opts: { attempts: 3 },
  } as Job<{ credentialId: string }>;
}

describe('CredentialRefreshProcessor', () => {
  it('refreshes the credential named by the job', async () => {
    const refreshed: string[] = [];
    const processor = new CredentialRefreshProcessor({
      refreshQueuedCredential: async (id: string) => {
        refreshed.push(id);
      },
    } as unknown as CronCredentialsService);

    await processor.process(job(0));

    expect(refreshed).toEqual(['cred-1']);
  });

  it.each([
    [0, false],
    [1, false],
    [2, true],
  ])(
    'tells the refresh whether attempt %i of 3 is the last',
    async (attemptsMade, isFinalAttempt) => {
      const seen: boolean[] = [];
      const processor = new CredentialRefreshProcessor({
        refreshQueuedCredential: async (
          _id: string,
          options: { isFinalAttempt?: boolean },
        ) => {
          seen.push(Boolean(options.isFinalAttempt));
        },
      } as unknown as CronCredentialsService);

      await processor.process(job(attemptsMade));

      expect(seen).toEqual([isFinalAttempt]);
    },
  );

  it('fails the job when the refresh fails, so the queue retries it', async () => {
    const processor = new CredentialRefreshProcessor({
      refreshQueuedCredential: async () => {
        throw new Error('Refresh unavailable');
      },
    } as unknown as CronCredentialsService);

    await expect(processor.process(job(0))).rejects.toThrow(
      'Refresh unavailable',
    );
  });
});
