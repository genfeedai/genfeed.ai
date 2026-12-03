import type { CronCredentialsService } from '@workers/crons/credentials/cron.credentials.service';
import { CredentialRefreshProcessor } from '@workers/processors/api/queues/credential-refresh/credential-refresh.processor';
import type { Job } from 'bullmq';

describe('CredentialRefreshProcessor', () => {
  it('refreshes the credential named by the job', async () => {
    const refreshed: string[] = [];
    const processor = new CredentialRefreshProcessor({
      refreshQueuedCredential: async (id: string) => {
        refreshed.push(id);
      },
    } as unknown as CronCredentialsService);

    await processor.process({
      data: { credentialId: 'cred-1' },
    } as Job<{ credentialId: string }>);

    expect(refreshed).toEqual(['cred-1']);
  });

  it('fails the job when the refresh fails, so the queue retries it', async () => {
    const processor = new CredentialRefreshProcessor({
      refreshQueuedCredential: async () => {
        throw new Error('Refresh unavailable');
      },
    } as unknown as CronCredentialsService);

    await expect(
      processor.process({
        data: { credentialId: 'cred-1' },
      } as Job<{ credentialId: string }>),
    ).rejects.toThrow('Refresh unavailable');
  });
});
