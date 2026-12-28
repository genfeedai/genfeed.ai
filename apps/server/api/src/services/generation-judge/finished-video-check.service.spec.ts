import type { VideoQaInspectionParams } from '@api/services/files-microservice/client/video-qa-inspection.types';
import { FinishedVideoCheckService } from '@api/services/generation-judge/finished-video-check.service';
import type { FinishedVideoReadyEvent } from '@api/services/output-check/output-check.constants';
import type { IVideoMergeSettings } from '@genfeedai/contracts/interfaces';
import { describe, expect, it, vi } from 'vitest';

const probe = (hasSound: boolean) =>
  JSON.stringify({
    format: { duration: '4.0' },
    streams: [
      { codec_type: 'video', height: 1280, width: 720 },
      ...(hasSound ? [{ channels: 2, codec_type: 'audio' }] : []),
    ],
  });

function build(
  options: {
    clipIds?: string[];
    existing?: Record<string, unknown>;
    hasSound?: boolean;
    isEnabled?: boolean;
    settings?: IVideoMergeSettings;
    shots?: { hasSourceSound: boolean; similarities: Array<number | null> };
    inspectError?: Error;
  } = {},
) {
  const video = {
    brandId: 'brand-1',
    cdnUrl: 'https://cdn.test/final.mp4',
    generationHarness: options.existing ?? null,
    id: 'final-1',
    mergeSettings: { clipIds: ['b', 'a', 'b'], ...options.settings },
    userId: 'user-1',
  };
  const updateMany = vi
    .fn()
    .mockResolvedValue({ count: options.existing ? 0 : 1 });
  const inspectVideoQa = vi.fn(async (_params: VideoQaInspectionParams) => {
    if (options.inspectError) throw options.inspectError;
    return {
      contactSheetUrl: null,
      decodeOk: true,
      detectLog: 'crop=720:1280:0:0',
      loudnessLog: options.hasSound === false ? null : 'I: -14.0 LUFS',
      probeJson: probe(options.hasSound !== false),
      shots: options.shots ?? { hasSourceSound: true, similarities: [1, 1, 1] },
    };
  });
  const capture = vi.fn().mockResolvedValue(undefined);
  const service = new FinishedVideoCheckService(
    {
      ingredient: {
        findFirst: async () => video,
        // In another order than the plan, and each clip once.
        findMany: async () =>
          (options.clipIds ?? ['a', 'b']).map((id) => ({
            cdnUrl: `https://cdn.test/${id}.mp4`,
            id,
          })),
        updateMany,
      },
      organizationSetting: {
        findFirst: async () => ({
          isVerifyVideoEnabled: options.isEnabled ?? true,
        }),
      },
    } as never,
    { inspectVideoQa } as never,
    { capture } as never,
    { warn: vi.fn() } as never,
  );
  return {
    capture,
    check: async (event: Partial<FinishedVideoReadyEvent> = {}) => {
      await service.check({
        ingredientId: 'final-1',
        organizationId: 'org-1',
        ...event,
      });
      return updateMany.mock.calls[0]?.[0].data.generationHarness.judge;
    },
    inspectVideoQa,
    updateMany,
  };
}

const failed = (judge: { checks: Array<{ code: string; passed: unknown }> }) =>
  judge.checks.filter(({ passed }) => passed === false).map(({ code }) => code);

describe('FinishedVideoCheckService', () => {
  it('looks for the clips in the order they were joined and stores a passed check', async () => {
    const { capture, check, inspectVideoQa, updateMany } = build();

    expect(await check()).toMatchObject({ state: 'passed' });

    expect(inspectVideoQa.mock.calls[0][0].shots).toEqual({
      transitionSeconds: 0,
      urls: [
        'https://cdn.test/b.mp4',
        'https://cdn.test/a.mp4',
        'https://cdn.test/b.mp4',
      ],
    });
    expect(updateMany.mock.calls[0][0].where).toMatchObject({
      id: 'final-1',
      organizationId: 'org-1',
    });
    expect(capture.mock.calls[0][0].properties).toMatchObject({
      is_broken: false,
      kind: 'finished_video',
      mode: 'observe',
      state: 'passed',
    });
  });

  it('names the missing shot and marks the video broken', async () => {
    const judge = await build({
      shots: { hasSourceSound: true, similarities: [0.98, 0.1, null] },
    }).check();

    expect(failed(judge)).toEqual(['shots']);
    expect(judge.isBroken).toBe(true);
    expect(
      judge.checks.find(({ code }: { code: string }) => code === 'shots')
        .message,
    ).toContain('shot 2 of 3');
  });

  it.each<[string, IVideoMergeSettings, boolean, string[]]>([
    ['clips with sound', {}, true, ['sound']],
    ['clips muted on request', { isMuteVideoAudio: true }, true, []],
    ['silent clips', {}, false, []],
    ['silent clips with music', { music: 'song-1' }, false, ['sound']],
  ])(
    'a video without sound from %s',
    async (_name, settings, hasSourceSound, codes) => {
      const judge = await build({
        hasSound: false,
        settings,
        shots: { hasSourceSound, similarities: [1, 1, 1] },
      }).check();

      expect(failed(judge)).toEqual(codes);
    },
  );

  it.each([
    [true, true, ['captions']],
    [true, false, []],
    // Nothing is said in silent clips, so there is nothing to caption.
    [false, true, []],
  ])(
    'captions with clip sound %s and missing %s',
    async (hasSourceSound, isCaptionMissing, codes) => {
      const judge = await build({
        settings: { isCaptionsEnabled: true },
        shots: { hasSourceSound, similarities: [1, 1, 1] },
      }).check(isCaptionMissing ? { isCaptionMissing } : {});

      expect(failed(judge)).toEqual(codes);
    },
  );

  it.each<[string, IVideoMergeSettings, string[] | undefined]>([
    ['cuts follow the beat', { isBeatSyncEnabled: true }, undefined],
    ['a clip was deleted', {}, ['a']],
  ])('does not look for shots when %s', async (_name, settings, clipIds) => {
    const { check, inspectVideoQa } = build({ clipIds, settings });
    await check();
    expect(inspectVideoQa.mock.calls[0][0].shots).toBeUndefined();
  });

  it('downloads nothing when the organization turned the check off', async () => {
    const { check, inspectVideoQa } = build({ isEnabled: false });
    expect(await check()).toMatchObject({ checks: [], state: 'skipped' });
    expect(inspectVideoQa).not.toHaveBeenCalled();
  });

  it('records a check that could not run as unavailable, not as a fault', async () => {
    expect(
      await build({ inspectError: new Error('files down') }).check(),
    ).toMatchObject({ checks: [], state: 'unavailable' });
  });

  it('uses what an export measured instead of downloading it again', async () => {
    const { check, inspectVideoQa } = build();
    const judge = await check({
      exportAssessment: {
        checkedAt: '2026-01-01T00:00:00.000Z',
        report: {
          blackSegments: [{ end: 4, start: 0 }],
          durationSeconds: 4,
          failures: [
            { code: 'BLACK_FRAMES', message: 'Black for 4s.', timestamp: 0 },
          ],
          freezeSegments: [],
          streams: [{ codecType: 'video' }],
        },
        state: 'evaluated',
      } as never,
    });

    expect(failed(judge)).toEqual(['black_frames']);
    expect(judge.isBroken).toBe(true);
    expect(inspectVideoQa).not.toHaveBeenCalled();
  });

  it('never replaces a verdict that is already there', async () => {
    const { capture, check, updateMany } = build({
      existing: { judge: { state: 'passed' }, status: 'skipped' },
    });
    await check();
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(capture).not.toHaveBeenCalled();
  });
});
