import {
  CREDENTIAL_REFRESH_QUEUE,
  type CredentialRefreshJobData,
} from '@genfeedai/contracts/queue';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { CronCredentialsService } from '@workers/crons/credentials/cron.credentials.service';
import type { Job } from 'bullmq';

@Processor(CREDENTIAL_REFRESH_QUEUE, { concurrency: 10 })
export class CredentialRefreshProcessor extends WorkerHost {
  constructor(private readonly credentials: CronCredentialsService) {
    super();
  }

  async process(job: Job<CredentialRefreshJobData>): Promise<void> {
    await this.credentials.refreshQueuedCredential(job.data.credentialId, {
      isFinalAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
    });
  }
}
