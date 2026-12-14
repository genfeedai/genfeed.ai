import { EditorRenderQueueService } from '@files/queues/editor-render-queue.service';
import type { VideoJobData } from '@files/shared/interfaces/job.interface';
import {
  FILE_JOB_PRIORITY as JOB_PRIORITY,
  FILE_JOB_TYPES as JOB_TYPES,
} from '@genfeedai/contracts/queue';
import type { Queue } from 'bullmq';
import { describe, expect, it } from 'vitest';

describe('EditorRenderQueueService', () => {
  it('queues an export once under its own id, with one retry', async () => {
    const jobs = new Map<string, { name: string; opts: object }>();
    const service = new EditorRenderQueueService({
      add: async (
        name: string,
        _data: VideoJobData,
        opts: { jobId: string },
      ) => {
        if (!jobs.has(opts.jobId)) {
          jobs.set(opts.jobId, { name, opts });
        }
        return { id: opts.jobId };
      },
      getJob: async () => undefined,
    } as unknown as Queue<VideoJobData>);
    const data = { id: 'editor-export-1' } as VideoJobData;

    await service.addEditorCompositionJob(data);
    await service.addEditorCompositionJob(data);

    expect([...jobs]).toEqual([
      [
        'editor-export-1',
        {
          name: JOB_TYPES.RENDER_EDITOR_COMPOSITION,
          opts: expect.objectContaining({
            attempts: 2,
            priority: JOB_PRIORITY.NORMAL,
          }),
        },
      ],
    ]);
  });
});
