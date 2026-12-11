import { readAcceptedGenerationCredentialMode } from '@api/queues/accepted-generation-credential-mode';
import { reserveIdempotentJob } from '@api/queues/idempotent-job';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  getProgressivePollDelayMs,
  REPLICATE_POLL_QUEUE,
  type ReplicatePollJobData,
} from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Optional } from '@nestjs/common';
import type { Queue } from 'bullmq';

@Traced()
@Injectable()
export class ReplicatePollQueueService {
  private readonly logContext = ReplicatePollQueueService.name;

  constructor(
    @InjectQueue(REPLICATE_POLL_QUEUE)
    @Optional()
    private readonly queue: Queue<ReplicatePollJobData>,
    private readonly logger: LoggerService,
    private readonly prisma: PrismaService,
  ) {}

  async recover(
    data: Omit<ReplicatePollJobData, 'isByok'>,
  ): Promise<string | undefined> {
    const candidate = await this.queue?.getJob(
      `replicate-poll-${data.ingredientId}-1`,
    );
    const first =
      candidate?.data?.organizationId === data.organizationId &&
      candidate?.data?.externalId === data.externalId
        ? candidate
        : undefined;
    const durableMode = await readAcceptedGenerationCredentialMode(
      this.prisma,
      {
        ...data,
        provider: 'replicate',
        externalId:
          data.outputIndex === undefined
            ? data.externalId
            : `${data.externalId}_${data.outputIndex}`,
      },
    );
    const isByok =
      durableMode ?? (first ? Boolean(first.data.isByok) : undefined);
    if (isByok === undefined) return undefined;
    return this.schedule({ ...data, isByok });
  }

  async schedule(
    data: Omit<ReplicatePollJobData, 'attempt'> & { attempt?: number },
    delayMs?: number,
  ): Promise<string | undefined> {
    if (!this.queue) {
      this.logger.warn(
        `${this.logContext}: queue not available, skipping schedule`,
      );
      return undefined;
    }

    const attempt = data.attempt ?? 1;
    const resolvedDelayMs = delayMs ?? getProgressivePollDelayMs(attempt);
    const jobId = `replicate-poll-${data.ingredientId}-${attempt}`;
    const reservation = await reserveIdempotentJob(this.queue, jobId);
    if (reservation.alreadyQueued) {
      this.logger.log(`${this.logContext}: poll attempt already queued`, {
        ingredientId: data.ingredientId,
        jobId,
        state: reservation.state,
      });
      return jobId;
    }
    const job = await this.queue.add(
      'poll-replicate-generation',
      { ...data, attempt },
      {
        attempts: 2,
        backoff: { delay: 5_000, type: 'exponential' },
        delay: resolvedDelayMs,
        jobId,
        removeOnComplete: attempt === 1 ? { age: 14 * 24 * 60 * 60 } : 100,
        removeOnFail: 50,
      },
    );

    this.logger.log(`${this.logContext}: scheduled poll attempt ${attempt}`, {
      delayMs: resolvedDelayMs,
      externalId: data.externalId,
      ingredientId: data.ingredientId,
      jobId: job.id,
    });
    return job.id ?? undefined;
  }
}
