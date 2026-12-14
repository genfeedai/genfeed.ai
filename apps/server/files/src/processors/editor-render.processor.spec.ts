import {
  EditorRenderProcessor,
  STOPPING_TASK_RETRY_DELAY_MS,
} from '@files/processors/editor-render.processor';
import {
  type RenderTaskProtectionService,
  RenderTaskStoppingError,
} from '@files/processors/render-task-protection.service';
import type { RemotionRenderJobService } from '@files/services/remotion/remotion-render-job.service';
import type { VideoJobData } from '@files/shared/interfaces/job.interface';
import { FILE_JOB_TYPES as JOB_TYPES } from '@genfeedai/contracts/queue';
import type { LoggerService } from '@libs/logger/logger.service';
import { DelayedError, type Job } from 'bullmq';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const whileRendering = vi.fn(<T>(render: () => Promise<T>) => render());
const renderJob = vi.fn(async (job: Job) => ({
  outputPath: `/renders/${job.id}.mp4`,
}));

const processor = new EditorRenderProcessor(
  { process: renderJob } as unknown as RemotionRenderJobService,
  { whileRendering } as unknown as RenderTaskProtectionService,
  { log: () => undefined, warn: () => undefined } as unknown as LoggerService,
);

const moveToDelayed = vi.fn(async () => undefined);
const jobNamed = (name: string) =>
  ({ id: 'export-1', moveToDelayed, name }) as unknown as Job<VideoJobData>;

describe('EditorRenderProcessor', () => {
  beforeEach(() => {
    whileRendering.mockClear();
    renderJob.mockClear();
    moveToDelayed.mockClear();
  });

  it('renders an editor composition while the task is protected', async () => {
    expect(
      await processor.process(
        jobNamed(JOB_TYPES.RENDER_EDITOR_COMPOSITION),
        'lock-1',
      ),
    ).toEqual({ outputPath: '/renders/export-1.mp4' });
    expect(whileRendering).toHaveBeenCalledOnce();
  });

  it('hands the job back to the queue without spending an attempt when its task is stopping', async () => {
    whileRendering.mockRejectedValueOnce(new RenderTaskStoppingError());
    const before = Date.now();

    await expect(
      processor.process(
        jobNamed(JOB_TYPES.RENDER_EDITOR_COMPOSITION),
        'lock-1',
      ),
    ).rejects.toBeInstanceOf(DelayedError);

    expect(moveToDelayed).toHaveBeenCalledOnce();
    const [retryAt, token] = moveToDelayed.mock.calls[0] as unknown as [
      number,
      string,
    ];
    expect(token).toBe('lock-1');
    expect(retryAt).toBeGreaterThanOrEqual(
      before + STOPPING_TASK_RETRY_DELAY_MS,
    );
    expect(renderJob).not.toHaveBeenCalled();
  });

  it('lets a failed render fail the job as before', async () => {
    renderJob.mockRejectedValueOnce(new Error('Chromium crashed'));

    await expect(
      processor.process(
        jobNamed(JOB_TYPES.RENDER_EDITOR_COMPOSITION),
        'lock-1',
      ),
    ).rejects.toThrow('Chromium crashed');
    expect(moveToDelayed).not.toHaveBeenCalled();
  });

  it('rejects a job that is not an editor render', async () => {
    await expect(
      processor.process(jobNamed(JOB_TYPES.RESIZE_VIDEO)),
    ).rejects.toThrow('Unknown editor render job type: resize-video');
    expect(whileRendering).not.toHaveBeenCalled();
  });
});
