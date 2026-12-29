import type { VideoQaInspectionParams } from '@api/services/files-microservice/client/video-qa-inspection.types';
import { PostCheckService } from '@api/services/post-check/post-check.service';
import type { PostCheckResult } from '@genfeedai/contracts/interfaces';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-29T10:00:00.000Z');
const UPDATED_AT = new Date('2026-12-29T09:59:00.000Z');

const inspection = (extra: Record<string, unknown> = {}) => ({
  contactSheetUrl: null,
  decodeOk: true,
  detectLog: 'crop=1080:1920:0:0',
  endFrameSsim: null,
  loudnessLog: null,
  probeJson: JSON.stringify({
    format: { duration: '10.0' },
    streams: [{ codec_type: 'video', height: 1920, width: 1080 }],
  }),
  ...extra,
});

const link = (id: string, extra: Record<string, unknown> = {}) => ({
  ingredient: {
    category: 'VIDEO',
    cdnUrl: `https://cdn.test/${id}.mp4`,
    generationHarness: null,
    id,
    ...extra,
  },
  ingredientId: id,
});

const post = (id: string, extra: Record<string, unknown> = {}) => ({
  brandId: 'brand-1',
  description: '<p>A calm note.</p>',
  id,
  ingredientLinks: [link('video-1')],
  order: 0,
  parentId: null,
  platform: 'tiktok',
  qualityCheck: null,
  targetSettings: null,
  updatedAt: UPDATED_AT,
  userId: 'owner-1',
  ...extra,
});

function build(
  rows: Array<ReturnType<typeof post>>,
  options: {
    banned?: string[];
    endFrame?: Record<string, unknown> | null;
    inspect?: (params: VideoQaInspectionParams) => Promise<unknown>;
  } = {},
) {
  const inspectVideoQa = vi.fn(options.inspect ?? (async () => inspection()));
  const record = vi.fn().mockResolvedValue(undefined);
  const logger = { error: vi.fn(), warn: vi.fn() };
  const executeRaw = vi.fn(
    async (_sql: TemplateStringsArray, ..._values: unknown[]) => 1,
  );
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const service = new PostCheckService(
    {
      $executeRaw: executeRaw,
      $queryRaw: vi.fn().mockResolvedValue(
        rows
          .filter((row) => !row.parentId)
          .map(({ id }) => ({
            groupId: 'release-1',
            id,
            organizationId: 'org-1',
          })),
      ),
      ingredient: {
        findFirst: vi.fn().mockResolvedValue(options.endFrame ?? null),
        updateMany,
      },
      post: { findMany: vi.fn().mockResolvedValue(rows) },
    } as never,
    { inspectVideoQa } as never,
    {
      findBannedPhrasesIn: vi.fn(async ({ text }: { text: string }) =>
        (options.banned ?? []).filter((word) => text.includes(word)),
      ),
    } as never,
    { record } as never,
    logger as never,
  );
  /** What was stored on each post, and the version it was stored for. */
  const stored = () =>
    executeRaw.mock.calls
      .filter(([sql]) => sql.join('').includes('"qualityCheck" ='))
      .map(([, json, checkedAt, id]) => ({
        checkedAt,
        id,
        result: JSON.parse(String(json)) as PostCheckResult,
      }));
  return {
    executeRaw,
    inspectVideoQa,
    logger,
    record,
    run: () => service.checkDuePosts(10, NOW),
    stored,
    updateMany,
  };
}

const broken = async () => inspection({ decodeOk: false });

describe('PostCheckService', () => {
  it('stays quiet about a post with nothing wrong', async () => {
    const { record, run, stored } = build([post('post-1')]);
    await run();
    expect(record).not.toHaveBeenCalled();
    expect(stored()).toMatchObject([
      {
        checkedAt: UPDATED_AT,
        id: 'post-1',
        result: { findings: [], state: 'clear' },
      },
    ]);
  });

  it('tells the owner once for a release, whatever its channels and findings', async () => {
    const { inspectVideoQa, record, run, stored } = build(
      [
        post('post-1', { description: 'So cheap' }),
        post('post-2', { description: 'So cheap', platform: 'instagram' }),
      ],
      { banned: ['cheap'], inspect: broken },
    );
    await run();
    // Both channels show the same file, so it is opened once.
    expect(inspectVideoQa).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0][0]).toMatchObject({
      alert: {
        deduplicationKey: 'post-check-found/org-1/release-1',
        payload: { brandId: 'brand-1', kind: 'post_check', postId: 'post-1' },
      },
      entityId: 'post-1',
      userId: 'owner-1',
      value:
        'The video does not open correctly. The text uses a word your brand does not allow: "cheap".',
    });
    expect(stored().map(({ result }) => result.state)).toEqual([
      'found',
      'found',
    ]);
  });

  it('does not look again when neither the text nor the media changed', async () => {
    const first = build([post('post-1')], { inspect: broken });
    await first.run();
    const qualityCheck = first.stored()[0].result;

    const moved = new Date('2026-12-29T10:05:00.000Z');
    const again = build([post('post-1', { qualityCheck, updatedAt: moved })], {
      inspect: broken,
    });
    await again.run();
    expect(again.inspectVideoQa).not.toHaveBeenCalled();
    expect(again.record).not.toHaveBeenCalled();
    expect(again.stored()).toEqual([
      { checkedAt: moved, id: 'post-1', result: qualityCheck },
    ]);

    for (const change of [
      { description: 'New text' },
      { ingredientLinks: [link('video-2')] },
    ]) {
      const changed = build([post('post-1', { qualityCheck, ...change })]);
      await changed.run();
      expect(changed.inspectVideoQa).toHaveBeenCalledTimes(1);
      expect(changed.stored()[0].result.state).toBe('clear');
    }
  });

  it('reads the replies of a thread with the post', async () => {
    const replyAt = new Date('2026-12-29T09:59:30.000Z');
    const { executeRaw, run, stored } = build(
      [
        post('post-1'),
        post('reply-1', {
          description: 'So cheap',
          ingredientLinks: [],
          parentId: 'post-1',
          updatedAt: replyAt,
        }),
      ],
      { banned: ['cheap'] },
    );
    await run();
    expect(stored()[0].result.findings).toMatchObject([
      { code: 'banned_words' },
    ]);
    const [, checkedAt, id] = executeRaw.mock.calls[1];
    expect([checkedAt, id]).toEqual([replyAt, 'reply-1']);
  });

  it('says nothing when it cannot run, and gives up after three tries', async () => {
    let qualityCheck: PostCheckResult | null = null;
    const down = async () => {
      throw new Error('files service down');
    };
    for (const [attempts, checkedAt] of [
      [1, null],
      [2, null],
      [3, UPDATED_AT],
    ] as const) {
      const { logger, record, run, stored } = build(
        [post('post-1', { qualityCheck })],
        { inspect: down },
      );
      await run();
      expect(record).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalled();
      const [entry] = stored();
      expect(entry).toMatchObject({
        checkedAt,
        result: { attempts, findings: [], state: 'unavailable' },
      });
      qualityCheck = entry.result;
    }
    const { inspectVideoQa, run } = build([post('post-1', { qualityCheck })], {
      inspect: down,
    });
    await run();
    expect(inspectVideoQa).not.toHaveBeenCalled();
  });

  it('still shows the finding on the post when the owner could not be told', async () => {
    const { logger, record, run, stored } = build([post('post-1')], {
      inspect: broken,
    });
    record.mockRejectedValue(new Error('no database'));
    await run();
    expect(stored()[0].result.state).toBe('found');
    expect(logger.error).toHaveBeenCalled();
  });

  describe('the receipt of a generated video', () => {
    const generated = (generationHarness: Record<string, unknown>) =>
      post('post-1', {
        ingredientLinks: [link('video-1', { generationHarness })],
      });

    it('keeps what was seen, with the end frame the request asked for', async () => {
      const { inspectVideoQa, run, updateMany } = build(
        [generated({ requestedEndFrameId: 'frame-1', status: 'applied' })],
        {
          endFrame: { cdnUrl: 'https://cdn.test/frame.png', id: 'frame-1' },
          inspect: async () => inspection({ endFrameSsim: 0.9 }),
        },
      );
      await run();
      expect(inspectVideoQa.mock.calls[0][0]).toMatchObject({
        endFrameUrl: 'https://cdn.test/frame.png',
        isBorderCheckEnabled: true,
      });
      const written = updateMany.mock.calls[0][0].data.generationHarness;
      expect(written).toMatchObject({
        judge: {
          checks: expect.arrayContaining([
            expect.objectContaining({ code: 'end_frame', passed: true }),
          ]),
          state: 'passed',
        },
        status: 'applied',
      });
    });

    it('says the comparison is unavailable when the end frame is gone', async () => {
      const { run, updateMany } = build([
        generated({ requestedEndFrameId: 'frame-1' }),
      ]);
      await run();
      expect(
        updateMany.mock.calls[0][0].data.generationHarness.judge.state,
      ).toBe('unavailable');
    });

    it('is written once, and never on an uploaded video', async () => {
      for (const row of [
        generated({ judge: { state: 'passed' } }),
        post('post-1'),
      ]) {
        const { inspectVideoQa, run, updateMany } = build([row]);
        await run();
        expect(inspectVideoQa).toHaveBeenCalledTimes(1);
        expect(updateMany).not.toHaveBeenCalled();
      }
    });
  });
});
