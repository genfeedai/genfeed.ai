import 'reflect-metadata';
import { EditorRenderProcessor } from '@files/processors/editor-render.processor';
import { FileProcessor } from '@files/processors/file.processor';
import { ImageProcessor } from '@files/processors/image.processor';
import { TaskProcessor } from '@files/processors/task.processor';
import { VideoProcessor } from '@files/processors/video.processor';
import { YoutubeProcessor } from '@files/processors/youtube.processor';
import {
  BULLMQ_LONG_JOB_LOCK_DURATION_MS,
  BULLMQ_LONG_JOB_LOCK_RENEW_TIME_MS,
  BULLMQ_LONG_JOB_STALLED_INTERVAL_MS,
} from '@libs/jobs/bullmq-worker-lock.options';
import { describe, expect, it } from 'vitest';

const WORKER_METADATA_KEY = 'bullmq:worker_metadata';

interface WorkerMetadata {
  concurrency?: number;
  lockDuration?: number;
  lockRenewTime?: number;
  stalledInterval?: number;
}

describe('files BullMQ processor concurrencies', () => {
  it.each([
    {
      expectedConcurrency: 1,
      isLongJob: true,
      name: 'EditorRenderProcessor',
      processor: EditorRenderProcessor,
    },
    {
      expectedConcurrency: 4,
      isLongJob: false,
      name: 'ImageProcessor',
      processor: ImageProcessor,
    },
    {
      expectedConcurrency: 4,
      isLongJob: false,
      name: 'FileProcessor',
      processor: FileProcessor,
    },
    {
      expectedConcurrency: 4,
      isLongJob: false,
      name: 'TaskProcessor',
      processor: TaskProcessor,
    },
    {
      expectedConcurrency: 2,
      isLongJob: true,
      name: 'VideoProcessor',
      processor: VideoProcessor,
    },
    {
      expectedConcurrency: 2,
      isLongJob: true,
      name: 'YoutubeProcessor',
      processor: YoutubeProcessor,
    },
  ])(
    '$name configures bounded worker concurrency $expectedConcurrency',
    ({ expectedConcurrency, isLongJob, processor }) => {
      const metadata = Reflect.getMetadata(WORKER_METADATA_KEY, processor) as
        | WorkerMetadata
        | undefined;

      expect(metadata).toBeDefined();
      expect(metadata?.concurrency).toBe(expectedConcurrency);

      if (isLongJob) {
        expect(metadata).toMatchObject({
          lockDuration: BULLMQ_LONG_JOB_LOCK_DURATION_MS,
          lockRenewTime: BULLMQ_LONG_JOB_LOCK_RENEW_TIME_MS,
          stalledInterval: BULLMQ_LONG_JOB_STALLED_INTERVAL_MS,
        });
      }
    },
  );
});
