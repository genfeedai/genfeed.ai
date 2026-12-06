import { reserveIdempotentJob } from '@api/queues/idempotent-job';
import {
  REPLICATE_WEBHOOK_QUEUE,
  type ReplicateWebhookJobData,
} from '@genfeedai/contracts/queue';
import type { ReplicateWebhookPayload } from '@libs/interfaces/webhook-payload.interface';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { JobsOptions, Queue } from 'bullmq';

export const REPLICATE_WEBHOOK_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: { delay: 3_000, type: 'exponential' },
  removeOnComplete: { age: 86_400, count: 1000 },
  removeOnFail: { age: 604_800, count: 2000 },
};

function sanitizeJobIdSegment(value: string): string {
  const sanitized = value.replace(/[^a-zA-Z0-9_-]/g, '_');
  return sanitized.length > 0 ? sanitized : 'unknown';
}

/**
 * Builds a deterministic, BullMQ-v5-safe (colon-free) job id for an inbound
 * Replicate webhook delivery so duplicate deliveries for the same prediction
 * and terminal status coalesce cleanly.
 */
export function buildReplicateWebhookJobId(
  predictionId: string,
  status?: string,
): string {
  const safeId = sanitizeJobIdSegment(predictionId);
  const safeStatus = sanitizeJobIdSegment(status || 'unknown');
  return `replicate-webhook-${safeId}-${safeStatus}`;
}

@Traced()
@Injectable()
export class ReplicateWebhookQueueService {
  private readonly logContext = ReplicateWebhookQueueService.name;

  constructor(
    @InjectQueue(REPLICATE_WEBHOOK_QUEUE)
    private readonly queue: Queue<ReplicateWebhookJobData>,
    private readonly logger: LoggerService,
  ) {}

  async enqueue(
    signedPayload: ReplicateWebhookPayload,
    workflowContinuationId?: string,
  ): Promise<{ deduplicated: boolean; jobId: string }> {
    const jobId = buildReplicateWebhookJobId(
      String(signedPayload.id ?? 'unknown'),
      typeof signedPayload.status === 'string'
        ? signedPayload.status
        : undefined,
    );

    const reservation = await reserveIdempotentJob(this.queue, jobId);
    if (reservation.alreadyQueued) {
      this.logger.log(`${this.logContext}: webhook delivery already queued`, {
        jobId,
        predictionId: signedPayload.id,
        state: reservation.state,
      });
      return { deduplicated: true, jobId };
    }

    const jobData: ReplicateWebhookJobData = {
      signedPayload: { ...signedPayload },
      ...(workflowContinuationId ? { workflowContinuationId } : {}),
    };

    const job = await this.queue.add('process-replicate-webhook', jobData, {
      ...REPLICATE_WEBHOOK_JOB_OPTIONS,
      jobId,
    });

    this.logger.log(`${this.logContext}: enqueued webhook delivery`, {
      jobId: job.id ?? jobId,
      predictionId: signedPayload.id,
      status: signedPayload.status,
    });

    return { deduplicated: false, jobId: job.id ?? jobId };
  }
}
