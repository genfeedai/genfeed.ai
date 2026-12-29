import type { FileJobData } from '@files/shared/interfaces/job.interface';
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

const FILE_JOB_CONFIGS: Partial<Record<JobType, JobConfig>> = {
  [JOB_TYPES.DOWNLOAD_FILE]: {
    attempts: 5,
    defaultPriority: JOB_PRIORITY.HIGH,
    delay: 1000,
  },
};

@Injectable()
export class FileQueueService extends BaseQueueService<FileJobData> {
  protected readonly jobConfigs = FILE_JOB_CONFIGS;

  constructor(
    @InjectQueue(QUEUE_NAMES.FILE_PROCESSING)
    queue: Queue<FileJobData>,
  ) {
    super(queue, FileQueueService.name);
  }

  async addDownloadJob(data: FileJobData): Promise<Job<FileJobData>> {
    return this.addJob(
      JOB_TYPES.DOWNLOAD_FILE,
      data,
      'download',
      data.params?.url || data.url || 'unknown URL',
    );
  }
}
