import type { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import type { DelayResumeJobData } from '@api/collections/workflows/services/workflow-executor.types';
import type { DelayPause } from '@api/collections/workflows/utils/workflow-delay-pause.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Queues the job that ends a delay. The graph runner calls it whenever a run is
 * left paused, so no caller of the executor has to (#14345).
 */
@Traced()
export class WorkflowDelayResumeService {
  constructor(
    private readonly queue: Pick<
      WorkflowExecutionQueueService,
      'queueDelayedResume'
    >,
    private readonly logger: LoggerService,
  ) {}

  /**
   * @param isRecorded whether the pause is stored. The recovery sweep then
   * covers a queue that cannot be reached now, so the run stays paused.
   */
  async queueResume(
    data: DelayResumeJobData,
    pause: Pick<DelayPause, 'queueName' | 'resumeAt'>,
    isRecorded: boolean,
  ): Promise<void> {
    try {
      await this.queue.queueDelayedResume(
        data,
        Math.max(0, pause.resumeAt.getTime() - Date.now()),
        pause.queueName,
      );
    } catch (error: unknown) {
      const isAccessDenied =
        error instanceof HttpException &&
        error.getStatus() === HttpStatus.FORBIDDEN;
      if (!isRecorded || isAccessDenied) throw error;
      this.logger.error(
        'Could not queue the resume of a delayed workflow run; the recovery sweep will',
        error,
        { delayNodeId: data.delayNodeId, executionId: data.executionId },
      );
    }
  }
}
