import type { VideoQaInspectionParams } from '@api/services/files-microservice/client/video-qa-inspection.types';
import { FileCheckService } from '@api/services/output-check/file-check.service';
import type { OutputFileCheckReport } from '@genfeedai/contracts/interfaces';
import { describe, expect, it, vi } from 'vitest';

const picture = { codec_type: 'video', height: 1280, width: 720 };
const sound = { channels: 2, codec_type: 'audio' };
const FLAT =
  'signalstats.YMIN=16 signalstats.YMAX=16 signalstats.UMIN=128 signalstats.UMAX=128 signalstats.VMIN=128 signalstats.VMAX=128'
    .split(' ')
    .map((line) => `lavfi.${line}`)
    .join('\n');

function build(options: {
  category: string;
  detectLog?: string;
  row?: Record<string, unknown>;
  shots?: { hasSourceSound: boolean; similarities: Array<number | null> };
  streams?: unknown[];
  transcript?: string | Error;
}) {
  const inspectVideoQa = vi.fn(async (_params: VideoQaInspectionParams) => ({
    contactSheetUrl: null,
    decodeOk: true,
    detectLog: options.detectLog ?? 'crop=720:1280:0:0',
    loudnessLog: 'I: -14.0 LUFS',
    probeJson: JSON.stringify({
      format: { duration: '4.0' },
      streams: options.streams ?? [picture, sound],
    }),
    ...(options.shots ? { shots: options.shots } : {}),
  }));
  const generateCaptions = vi.fn(async () => {
    if (options.transcript instanceof Error) throw options.transcript;
    return `1\n00:00:00,000 --> 00:00:04,000\n${options.transcript ?? ''}`;
  });
  const update = vi.fn();
  const findFirst = vi.fn(async (_query: unknown) => ({
    brandId: 'brand-1',
    category: options.category,
    cdnUrl: 'https://cdn.test/file',
    id: 'file-1',
    s3Key: 'ingredients/file-1',
    ...options.row,
  }));
  const service = new FileCheckService(
    {
      ingredient: {
        findFirst,
        // In another order than asked, and each clip once.
        findMany: async () =>
          ['a', 'b'].map((id) => ({ cdnUrl: `https://cdn.test/${id}`, id })),
        update,
        updateMany: update,
      },
    } as never,
    { inspectVideoQa } as never,
    { generateCaptions } as never,
    { record: vi.fn() } as never,
    { warn: vi.fn() } as never,
  );
  const check = (input = {}) =>
    service.check({
      ingredientId: 'file-1',
      organizationId: 'org-1',
      ...input,
    });
  return { check, findFirst, generateCaptions, inspectVideoQa, update };
}

const failed = ({ checks }: OutputFileCheckReport) =>
  checks.filter(({ passed }) => passed === false).map(({ code }) => code);

describe('FileCheckService', () => {
  it('finds a blank image of another shape, for free', async () => {
    const { check, generateCaptions } = build({
      category: 'IMAGE',
      detectLog: FLAT,
      streams: [picture],
    });
    const report = await check({ requested: { height: 720, width: 1280 } });

    expect(failed(report)).toEqual(['blank', 'shape']);
    expect(report).toMatchObject({ isBroken: true, kind: 'image', paid: null });
    expect(generateCaptions).not.toHaveBeenCalled();
  });

  it('finds a clip of another length, for free', async () => {
    const { check } = build({ category: 'VIDEO' });
    const report = await check({ requested: { durationSeconds: 8 } });
    expect(failed(report)).toEqual(['duration']);
    expect(report).toMatchObject({ kind: 'clip', paid: null });
  });

  it('looks for the clips of a joined video in the given order', async () => {
    const { check, inspectVideoQa } = build({
      category: 'VIDEO',
      row: { mergeSettings: { transition: 'none' } },
      shots: { hasSourceSound: true, similarities: [1, 0.1, 1] },
      streams: [picture],
    });
    const report = await check({ clipIds: ['b', 'a', 'b'] });

    expect(inspectVideoQa.mock.calls[0]?.[0].shots?.urls).toEqual([
      'https://cdn.test/b',
      'https://cdn.test/a',
      'https://cdn.test/b',
    ]);
    expect(failed(report)).toEqual(['shots', 'sound']);
    expect(report).toMatchObject({ kind: 'finished_video', paid: null });
  });

  it('refuses a clip that is not in the organization', async () => {
    const { check, inspectVideoQa } = build({ category: 'VIDEO' });
    await expect(check({ clipIds: ['a', 'elsewhere'] })).rejects.toMatchObject({
      status: 404,
    });
    expect(inspectVideoQa).not.toHaveBeenCalled();
  });

  it('gives the price of comparing a voice and does not transcribe it', async () => {
    const { check, generateCaptions } = build({
      category: 'VOICE',
      streams: [sound],
    });
    const report = await check({ script: 'Our mug keeps tea hot.' });

    expect(report.paid).toMatchObject({
      expectedCostUsd: 0.04,
      maximumCostUsd: 0.1,
      state: 'not_started',
    });
    expect(report.state).toBe('unavailable');
    expect(generateCaptions).not.toHaveBeenCalled();
  });

  it('compares a voice with its script when the price is accepted', async () => {
    const { check, generateCaptions } = build({
      category: 'VOICE',
      row: {
        generationHarness: { enhancedPrompt: 'Our new mug keeps tea hot.' },
      },
      streams: [sound],
      transcript: 'Our mug',
    });
    const report = await check({ acceptedCostUsd: 0.1 });

    expect(generateCaptions).toHaveBeenCalledTimes(1);
    expect(failed(report)).toEqual(['words']);
    expect(report).toMatchObject({ isBroken: true, paid: { state: 'done' } });
  });

  describe('a clip that speaks a script', () => {
    const row = {
      generationHarness: {
        // As stored on a video that was waiting for the check that ran by itself.
        adDialogue: { script: 'Try this serum today.', status: 'pending' },
      },
    };

    it('gives the price of comparing the speech and does not transcribe it', async () => {
      const { check, generateCaptions } = build({ category: 'VIDEO', row });
      expect(await check()).toMatchObject({
        kind: 'clip',
        paid: { maximumCostUsd: 0.1, state: 'not_started' },
        state: 'unavailable',
      });
      expect(await check({ acceptedCostUsd: 0.09 })).toMatchObject({
        paid: { state: 'not_started' },
      });
      expect(generateCaptions).not.toHaveBeenCalled();
    });

    it('names the words that differ when the price is accepted', async () => {
      const { check, update } = build({
        category: 'VIDEO',
        row,
        transcript: 'Try this cream today please',
      });
      const report = await check({ acceptedCostUsd: 0.1 });
      expect(failed(report)).toEqual(['words']);
      expect(report.checks.at(-1)?.message).toBe(
        'The speech differs from its script of 4 words. Changed: serum to cream. Added: please.',
      );
      expect(report.paid?.state).toBe('done');
      expect(update).not.toHaveBeenCalled();
    });

    it('says the speech was not compared when the provider is down', async () => {
      const { check } = build({
        category: 'VIDEO',
        row,
        transcript: new Error('provider down'),
      });
      expect(await check({ acceptedCostUsd: 0.1 })).toMatchObject({
        isBroken: false,
        paid: { state: 'unavailable' },
        state: 'unavailable',
      });
    });

    it('has nothing to pay for in a clip without sound', async () => {
      const { check, generateCaptions } = build({
        category: 'VIDEO',
        row,
        streams: [picture],
      });
      expect((await check({ acceptedCostUsd: 1 })).paid).toBeNull();
      expect(generateCaptions).not.toHaveBeenCalled();
    });
  });

  it('has no paid part for a voice without a script', async () => {
    const { check } = build({ category: 'VOICE', streams: [sound] });
    expect(await check({ acceptedCostUsd: 1 })).toMatchObject({
      paid: null,
      state: 'passed',
    });
  });

  it('reads only the given organization and stores nothing', async () => {
    const { check, findFirst, update } = build({ category: 'VIDEO' });
    await check();
    expect(findFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { organizationId: 'org-1' },
    });
    expect(update).not.toHaveBeenCalled();
  });
});
