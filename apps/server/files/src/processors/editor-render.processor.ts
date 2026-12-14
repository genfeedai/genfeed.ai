import {
  RenderTaskProtectionService,
  RenderTaskStoppingError,
} from '@files/processors/render-task-protection.service';
import { RemotionRenderJobService } from '@files/services/remotion/remotion-render-job.service';
import type { VideoJobData } from '@files/shared/interfaces/job.interface';
import {
  FILE_JOB_TYPES as JOB_TYPES,
  FILE_QUEUE_NAMES as QUEUE_NAMES,
} from '@genfeedai/contracts/queue';
import { withLongJobWorkerOptions } from '@libs/jobs/bullmq-worker-lock.options';
import { LoggerService } from '@libs/logger/logger.service';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { DelayedError, type Job } from 'bullmq';

/** How long a job handed back by a stopping task waits before the next task takes it. */
export const STOPPING_TASK_RETRY_DELAY_MS = 15_000;

/** One render at a time: `resolveRenderParallelism` gives it the whole machine. */
@Processor(
  QUEUE_NAMES.EDITOR_RENDER,
  withLongJobWorkerOptions({ concurrency: 1 }),
)
export class EditorRenderProcessor extends WorkerHost {
  constructor(
    private readonly remotionRenderJobService: RemotionRenderJobService,
    private readonly renderTaskProtection: RenderTaskProtectionService,
    private readonly logger: LoggerService,
  ) {
    super();
  }

  async process(job: Job<VideoJobData>, token?: string): Promise<unknown> {
    this.logger.log(`Processing editor render job ${job.id}`);

    if (job.name !== JOB_TYPES.RENDER_EDITOR_COMPOSITION) {
      throw new Error(`Unknown editor render job type: ${job.name}`);
    }
    try {
      return await this.renderTaskProtection.whileRendering(() =>
        this.remotionRenderJobService.process(job),
      );
    } catch (error: unknown) {
      if (!(error instanceof RenderTaskStoppingError) || !token) {
        throw error;
      }
      // Back to delayed without spending an attempt; the delayed job keeps the
      // backlog above zero, so the render service scales a task back up for it.
      this.logger.warn(
        `Editor render job ${job.id} went back to the queue: its task is stopping`,
      );
      await job.moveToDelayed(Date.now() + STOPPING_TASK_RETRY_DELAY_MS, token);
      throw new DelayedError();
    }
  }
}
