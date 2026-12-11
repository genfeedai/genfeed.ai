import type { VideoQaInspectionParams } from '@api/services/files-microservice/client/video-qa-inspection.types';
import { GenerationJudgeService } from '@api/services/generation-judge/generation-judge.service';
import { describe, expect, it, vi } from 'vitest';

const PROBE = JSON.stringify({
  format: { duration: '5.0' },
  streams: [{ codec_type: 'video', height: 1280, width: 720 }],
});

function build(options: {
  harness?: Record<string, unknown> | null;
  inspect?: () => Promise<unknown>;
  endFrame?: Record<string, unknown> | null;
}) {
  const video = {
    cdnUrl: 'https://cdn.test/video.mp4',
    generationHarness:
      options.harness === undefined
        ? { requestedEndFrameId: 'frame-1', status: 'applied' }
        : options.harness,
    id: 'video-1',
  };
  const findFirst = vi
    .fn()
    .mockImplementation(async ({ where }: { where: { id: string } }) =>
      where.id === 'video-1'
        ? video
        : options.endFrame === undefined
          ? { cdnUrl: 'https://cdn.test/frame.png', id: 'frame-1' }
          : options.endFrame,
    );
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const inspectVideoQa = vi.fn<
    (params: VideoQaInspectionParams) => Promise<unknown>
  >(
    options.inspect ??
      (async () => ({
        contactSheetUrl: null,
        decodeOk: true,
        detectLog: 'crop=720:1280:0:0',
        endFrameSsim: 0.9,
        loudnessLog: null,
        probeJson: PROBE,
      })),
  );
  const logger = { warn: vi.fn() };
  const service = new GenerationJudgeService(
    { ingredient: { findFirst, updateMany } } as never,
    { inspectVideoQa } as never,
    logger as never,
  );
  return { findFirst, inspectVideoQa, logger, service, updateMany };
}

describe('GenerationJudgeService', () => {
  it('judges a finished video against its end frame and writes the verdict on its receipt', async () => {
    const { inspectVideoQa, service, updateMany } = build({});

    await service.judge('org-1', 'video-1');

    expect(inspectVideoQa).toHaveBeenCalledWith(
      expect.objectContaining({
        endFrameUrl: 'https://cdn.test/frame.png',
        isBorderCheckEnabled: true,
        videoUrl: 'https://cdn.test/video.mp4',
      }),
    );
    const written = updateMany.mock.calls[0][0].data.generationHarness;
    expect(written.status).toBe('applied');
    expect(written.judge.state).toBe('passed');
    expect(
      written.judge.checks.find(
        (check: { code: string }) => check.code === 'end_frame',
      ),
    ).toMatchObject({ passed: true, score: 0.9 });
  });

  it('keeps a requested end-frame comparison unavailable when its reference cannot be loaded', async () => {
    const { service, updateMany } = build({
      endFrame: null,
      inspect: async () => ({
        decodeOk: true,
        detectLog: 'crop=720:1280:0:0',
        endFrameSsim: null,
        loudnessLog: null,
        probeJson: PROBE,
      }),
    });
    await service.judge('org-1', 'video-1');
    expect(
      updateMany.mock.calls[0][0].data.generationHarness.judge,
    ).toMatchObject({
      state: 'unavailable',
      checks: expect.arrayContaining([
        expect.objectContaining({ code: 'end_frame', passed: null }),
      ]),
    });
  });

  it('judges once: a receipt with a verdict, or no receipt, is left alone', async () => {
    for (const harness of [{ judge: { state: 'passed' } }, null]) {
      const { inspectVideoQa, service, updateMany } = build({ harness });
      await service.judge('org-1', 'video-1');
      expect(inspectVideoQa).not.toHaveBeenCalled();
      expect(updateMany).not.toHaveBeenCalled();
    }
  });

  it('runs without an end frame when none was requested', async () => {
    const { inspectVideoQa, service } = build({
      harness: { status: 'skipped' },
    });

    await service.judge('org-1', 'video-1');

    expect(inspectVideoQa.mock.calls[0][0]).not.toHaveProperty('endFrameUrl');
  });

  it('records unavailable, never a failure, when the inspection cannot run', async () => {
    const { logger, service, updateMany } = build({
      inspect: async () => {
        throw new Error('files service down');
      },
    });

    await service.judge('org-1', 'video-1');

    expect(logger.warn).toHaveBeenCalled();
    expect(
      updateMany.mock.calls[0][0].data.generationHarness.judge,
    ).toMatchObject({ checks: [], state: 'unavailable' });
  });
});
