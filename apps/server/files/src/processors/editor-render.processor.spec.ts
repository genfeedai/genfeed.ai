import { EditorRenderProcessor } from '@files/processors/editor-render.processor';
import type { RemotionRenderJobService } from '@files/services/remotion/remotion-render-job.service';
import type { VideoJobData } from '@files/shared/interfaces/job.interface';
import { FILE_JOB_TYPES as JOB_TYPES } from '@genfeedai/contracts/queue';
import type { LoggerService } from '@libs/logger/logger.service';
import type { Job } from 'bullmq';
import { describe, expect, it } from 'vitest';

const processor = new EditorRenderProcessor(
  {
    process: async (job: Job) => ({ outputPath: `/renders/${job.id}.mp4` }),
  } as unknown as RemotionRenderJobService,
  { log: () => undefined } as unknown as LoggerService,
);

const jobNamed = (name: string) =>
  ({ id: 'export-1', name }) as Job<VideoJobData>;

describe('EditorRenderProcessor', () => {
  it('returns the render of an editor composition', async () => {
    expect(
      await processor.process(jobNamed(JOB_TYPES.RENDER_EDITOR_COMPOSITION)),
    ).toEqual({ outputPath: '/renders/export-1.mp4' });
  });

  it('rejects a job that is not an editor render', async () => {
    await expect(
      processor.process(jobNamed(JOB_TYPES.RESIZE_VIDEO)),
    ).rejects.toThrow('Unknown editor render job type: resize-video');
  });
});
