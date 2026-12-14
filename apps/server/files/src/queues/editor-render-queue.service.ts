import type { VideoJobData } from '@files/shared/interfaces/job.interface';
import type { JobConfig } from '@files/shared/interfaces/job-config.interface';
import { BaseQueueService } from '@files/shared/services/base-queue/base-queue.service';
import {
  FILE_JOB_PRIORITY as JOB_PRIORITY,
  FILE_JOB_TYPES as JOB_TYPES,
  type FileJobType as JobType,
  FILE_QUEUE_NAMES as QUEUE_NAMES,
} from '@genfeedai/contracts/queue';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';

const EDITOR_RENDER_JOB_CONFIGS: Partial<Record<JobType, JobConfig>> = {
  [JOB_TYPES.RENDER_EDITOR_COMPOSITION]: {
    attempts: 2,
    defaultPriority: JOB_PRIORITY.NORMAL,
    delay: 5000,
    removeOnComplete: { age: 3600, count: 1000 },
    removeOnFail: { age: 86400, count: 5000 },
  },
};

/**
 * Editor exports wait on their own queue, so their consumer can run on compute
 * sized for Chromium and its backlog alone can start and stop that compute.
 */
@Injectable()
export class EditorRenderQueueService extends BaseQueueService<VideoJobData> {
  protected readonly jobConfigs = EDITOR_RENDER_JOB_CONFIGS;

  constructor(
    @InjectQueue(QUEUE_NAMES.EDITOR_RENDER) queue: Queue<VideoJobData>,
  ) {
    super(queue, EditorRenderQueueService.name);
  }

  async addEditorCompositionJob(
    data: VideoJobData,
  ): Promise<Job<VideoJobData>> {
    return this.addJob(
      JOB_TYPES.RENDER_EDITOR_COMPOSITION,
      data,
      'editor composition',
      undefined,
      data.id,
    );
  }
}
