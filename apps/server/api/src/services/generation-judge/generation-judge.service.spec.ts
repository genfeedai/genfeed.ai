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
  file?: Record<string, unknown>;
  isEnabled?: boolean;
  isBudgetLeft?: boolean;
  spoken?: string | Error;
}) {
  const video = {
    category: 'VIDEO',
    cdnUrl: 'https://cdn.test/video.mp4',
    generationHarness:
      options.harness === undefined
        ? { requestedEndFrameId: 'frame-1', status: 'applied' }
        : options.harness,
    id: 'video-1',
    ...options.file,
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
  const generateCaptions = vi.fn(async () => {
    if (options.spoken instanceof Error) throw options.spoken;
    return `1\n00:00:00,000 --> 00:00:05,000\n${options.spoken ?? ''}\n`;
  });
  const capture = vi.fn().mockResolvedValue(undefined);
  const service = new GenerationJudgeService(
    {
      ingredient: { findFirst, updateMany },
      organizationSetting: {
        findFirst: async () =>
          options.isEnabled === undefined
            ? null
            : { isVerifyIngredientEnabled: options.isEnabled },
      },
    } as never,
    { inspectVideoQa } as never,
    { generateCaptions } as never,
    {
      reserve: async () =>
        options.isBudgetLeft === false ? null : { keys: [], micros: 1 },
    } as never,
    { record: vi.fn().mockRejectedValue(new Error('ledger down')) } as never,
    { capture } as never,
    logger as never,
  );
  const verdict = () =>
    updateMany.mock.calls[0]?.[0].data.generationHarness.judge;
  return {
    capture,
    findFirst,
    generateCaptions,
    inspectVideoQa,
    logger,
    service,
    updateMany,
    verdict,
  };
}

const SCRIPT =
  'Try this serum today [whispers] and see the change in seven days';
const VOICE = {
  file: { category: 'VOICE', s3Key: 'ingredients/musics/voice-1' },
  harness: { enhancedPrompt: SCRIPT, status: 'skipped' },
  inspect: async () => ({
    contactSheetUrl: null,
    decodeOk: true,
    detectLog: '',
    loudnessLog: 'I: -16 LUFS',
    probeJson: JSON.stringify({
      format: { duration: '5.0' },
      streams: [{ channels: 1, codec_type: 'audio' }],
    }),
  }),
};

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

  it('records a switched-off check as skipped and looks at nothing', async () => {
    const { inspectVideoQa, service, verdict } = build({ isEnabled: false });

    await service.judge('org-1', 'video-1');

    expect(inspectVideoQa).not.toHaveBeenCalled();
    expect(verdict()).toMatchObject({ checks: [], state: 'skipped' });
  });

  it('marks a clip that is black from start to end as broken, one with a black moment as failed only', async () => {
    for (const [end, isBroken] of [
      ['5', true],
      ['1', undefined],
    ] as const) {
      const { service, verdict } = build({
        harness: { status: 'applied' },
        inspect: async () => ({
          contactSheetUrl: null,
          decodeOk: true,
          detectLog: `crop=720:1280:0:0\nblack_start:0 black_end:${end}`,
          loudnessLog: null,
          probeJson: PROBE,
        }),
      });
      await service.judge('org-1', 'video-1');
      expect(verdict().state).toBe('failed');
      expect(verdict().isBroken).toBe(isBroken);
    }
  });

  it('compares a clip with the shape and length asked for', async () => {
    const { service, verdict } = build({
      harness: {
        requestedMedia: { durationSeconds: 10, height: 1080, width: 1920 },
        status: 'applied',
      },
    });

    await service.judge('org-1', 'video-1');

    const failed = verdict().checks.filter(
      (check: { passed: boolean | null }) => check.passed === false,
    );
    expect(failed.map((check: { code: string }) => check.code)).toEqual([
      'shape',
      'duration',
    ]);
    expect(verdict().isBroken).toBeUndefined();
  });

  it('finds a picture that is one flat colour', async () => {
    const { capture, inspectVideoQa, service, verdict } = build({
      file: { category: 'IMAGE', userId: 'user-1' },
      harness: { status: 'applied' },
      inspect: async () => ({
        contactSheetUrl: null,
        decodeOk: true,
        detectLog: ['Y', 'U', 'V']
          .flatMap((channel) => [
            `signalstats.${channel}MIN=16`,
            `signalstats.${channel}MAX=16`,
          ])
          .join('\n'),
        loudnessLog: null,
        probeJson: PROBE,
      }),
    });

    await service.judge('org-1', 'video-1');

    expect(inspectVideoQa.mock.calls[0][0]).toMatchObject({ isStill: true });
    expect(verdict()).toMatchObject({ isBroken: true, state: 'failed' });
    expect(capture.mock.calls[0][0]).toMatchObject({
      distinctId: 'user-1',
      properties: {
        failure_codes: ['blank'],
        is_broken: true,
        kind: 'image',
        mode: 'observe',
      },
    });
  });

  it('marks an image that does not open as broken', async () => {
    const { service, verdict } = build({
      file: { category: 'IMAGE' },
      harness: { status: 'applied' },
      inspect: async () => ({
        contactSheetUrl: null,
        decodeOk: false,
        detectLog: '',
        loudnessLog: null,
        // ffprobe still lists a stream for a file that is no picture.
        probeJson: JSON.stringify({
          streams: [{ codec_type: 'video', height: 0, width: 0 }],
        }),
      }),
    });

    await service.judge('org-1', 'video-1');

    expect(verdict()).toMatchObject({ isBroken: true, state: 'failed' });
  });

  it('passes a voice that says its script, stage directions aside, even when its cost cannot be recorded', async () => {
    const { service, verdict } = build({
      ...VOICE,
      spoken: 'try this serum today and see the change in 7 days',
    });

    await service.judge('org-1', 'video-1');

    expect(verdict().state).toBe('passed');
  });

  it('marks a voice that misses words of its script as broken', async () => {
    const { service, verdict } = build({
      ...VOICE,
      spoken: 'try this serum today',
    });

    await service.judge('org-1', 'video-1');

    expect(verdict()).toMatchObject({ isBroken: true, state: 'failed' });
  });

  it('never fails a voice whose words could not be compared, and pays nothing past the cap', async () => {
    const capped = build({ ...VOICE, isBudgetLeft: false });
    const down = build({ ...VOICE, spoken: new Error('provider down') });
    for (const { service, verdict } of [capped, down]) {
      await service.judge('org-1', 'video-1');
      expect(verdict().state).toBe('unavailable');
      expect(verdict().isBroken).toBeUndefined();
    }
    expect(capped.generateCaptions).not.toHaveBeenCalled();
  });

  it('does not pay to transcribe a silent voice', async () => {
    const { generateCaptions, service, verdict } = build({
      ...VOICE,
      inspect: async () => ({
        ...(await VOICE.inspect()),
        loudnessLog: 'silence_start: 0',
      }),
    });

    await service.judge('org-1', 'video-1');

    expect(generateCaptions).not.toHaveBeenCalled();
    expect(verdict()).toMatchObject({ isBroken: true, state: 'failed' });
  });
});
