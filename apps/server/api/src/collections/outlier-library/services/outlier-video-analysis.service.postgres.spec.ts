import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  OUTLIER_ANALYSIS_MAX_CALL_USD,
  OUTLIER_ANALYSIS_MAX_OUTPUT_TOKENS,
  OUTLIER_ANALYSIS_MAX_PRICE,
  OUTLIER_ANALYSIS_WEEKLY_CAP,
  OUTLIER_ANALYSIS_WEEKLY_COST_USD,
  startOfReadWeek,
} from '@api/collections/outlier-library/outlier-library-weekly-read.constants';
import type { OutlierAnalysisCandidate } from '@api/collections/outlier-library/outlier-video-analysis.types';
import type { OutlierVideoAnswer } from '@api/collections/outlier-library/outlier-video-breakdown.util';
import { OutlierAnalysisBudgetService } from '@api/collections/outlier-library/services/outlier-analysis-budget.service';
import { OutlierLibraryService } from '@api/collections/outlier-library/services/outlier-library.service';
import { OutlierVideoAnalysisService } from '@api/collections/outlier-library/services/outlier-video-analysis.service';
import { readAssessmentMedia } from '@api/services/content-quality/media-assessment-bytes.util';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import { Platform } from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
vi.mock('@api/services/content-quality/media-assessment-bytes.util', () => ({
  MEDIA_ASSESSMENT_MAX_BYTES: 12 * 1024 * 1024,
  readAssessmentMedia: vi.fn(),
}));

// Share CI's explicitly provisioned verification DB; isolate the fixture in its
// own schema built from the real migrations. Never use DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-30T10:00:00.000Z');
const ANSWER: OutlierVideoAnswer = {
  format: 'demo',
  isReadable: true,
  opening: 'The finished result fills the screen',
  pacing: 'A new shot about every 2 seconds',
  structure: [{ endSeconds: 28, startSeconds: 0, what: 'One tool in use' }],
  whyItMayWork: 'The result comes first.',
};

describe.skipIf(!connectionString)(
  'outlier video analysis PostgreSQL (#12311)',
  () => {
    const schema = `outlier_video_${randomUUID().replaceAll('-', '')}`;
    let pool: Pool;
    let prisma: PrismaClient;
    let library: OutlierLibraryService;
    let budget: OutlierAnalysisBudgetService;
    let analysis: OutlierVideoAnalysisService;
    const logger = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };
    // The stand-in provider: nothing here reaches a paid model.
    let calls = 0;
    let respond: () => { content: string; cost?: number };
    let durationSeconds: number | null = 28;
    let sizeBytes = 5;
    const openedFiles: string[] = [];
    const requests: unknown[] = [];

    beforeAll(async () => {
      if (!connectionString) {
        throw new Error('Explicit disposable database required');
      }
      const url = new URL(connectionString);
      if (
        !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
        url.pathname !== '/billing_scope_test'
      ) {
        throw new Error('Disposable local database required');
      }
      pool = new Pool({ connectionString });
      await pool.query(`CREATE SCHEMA "${schema}"`);
      const client = await pool.connect();
      try {
        await client.query(`SET search_path TO "${schema}"`);
        for (const name of [
          '20261128000000_outlier_library_store',
          '20261128010000_outlier_library_weekly_read',
          '20261128020000_outlier_library_retention',
          '20261205200000_outlier_posts_rank_ratio',
          '20261205210000_outlier_creators_niche_source',
          '20261214110000_outlier_library_x_platform',
          '20261215100000_outlier_post_cover_link',
          '20261224190000_outlier_creator_posted_by',
          '20261228120000_outlier_video_analyses',
          '20261229230000_outlier_creator_avatar_copy',
        ]) {
          let sql = readFileSync(
            path.resolve(
              __dirname,
              `../../../../../../../packages/prisma/prisma/migrations/${name}/migration.sql`,
            ),
            'utf8',
          );
          if (name.endsWith('weekly_read')) {
            // platform_settings is not part of this fixture.
            sql = sql.slice(0, sql.indexOf('ALTER TABLE "platform_settings"'));
          }
          await client.query(sql);
        }
      } finally {
        client.release();
      }
      url.searchParams.set('options', `-c search_path=${schema}`);
      prisma = new PrismaClient({
        adapter: new PrismaPg(
          { connectionString: url.toString(), max: 20 },
          { schema },
        ),
        transactionOptions: { maxWait: 20_000, timeout: 20_000 },
      });
      const db = asPrismaService(prisma);
      library = new OutlierLibraryService(db, {
        deleteFiles: async () => undefined,
        store: async () => undefined,
      } as never);
      budget = new OutlierAnalysisBudgetService(db);
      const mediaCompletion = async (request: unknown) => {
        calls += 1;
        requests.push(request);
        const { content, cost } = respond();
        return {
          choices: [
            {
              finish_reason: 'stop',
              message: { content, role: 'assistant' },
            },
          ],
          id: `call-${calls}`,
          usage: {
            completion_tokens: 1,
            ...(cost === undefined ? {} : { cost }),
            prompt_tokens: 1,
            total_tokens: 2,
          },
        };
      };
      // The real dispatcher over the stand-in, so a hidden retry would show.
      const dispatcher: LlmDispatcherService = Object.create(
        LlmDispatcherService.prototype,
      );
      Object.assign(dispatcher, {
        dispatchWithTelemetry: (run: () => unknown) => run(),
        openRouterService: { mediaCompletion },
        preferredProviderForModel: () => 'openrouter',
      });
      analysis = new OutlierVideoAnalysisService(
        db,
        budget,
        {
          probeMediaFromUrl: async (link: string) => {
            openedFiles.push(link);
            return { durationSeconds, sizeBytes };
          },
        } as never,
        dispatcher,
        logger as never,
      );
    });

    beforeEach(async () => {
      await prisma.outlierVideoAnalysis.deleteMany();
      await prisma.outlierAnalysisBudget.deleteMany();
      await prisma.outlierPost.deleteMany();
      await prisma.outlierCreator.deleteMany();
      calls = 0;
      durationSeconds = 28;
      sizeBytes = 5;
      openedFiles.length = 0;
      requests.length = 0;
      respond = () => ({ content: JSON.stringify(ANSWER), cost: 0.0035 });
      vi.mocked(readAssessmentMedia).mockResolvedValue({
        bytes: Buffer.from('video'),
        mimeType: 'video/mp4',
      });
      logger.error.mockClear();
    });

    afterAll(async () => {
      await prisma?.$disconnect();
      if (pool) {
        await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await pool.end();
      }
    });

    /** One listed video of its own creator, ready to be watched. */
    async function listVideo(
      name: string,
      {
        platform = Platform.INSTAGRAM,
        ratio = 5,
        videoUrl = `https://cdn.example.test/${name}.mp4`,
      }: {
        platform?: OutlierAnalysisCandidate['platform'];
        ratio?: number;
        videoUrl?: string | null;
      } = {},
    ): Promise<OutlierAnalysisCandidate> {
      const creator = await prisma.outlierCreator.create({
        data: {
          externalId: name,
          handle: name,
          medianViews: 10_000,
          nicheTags: ['ai'],
          platform,
        },
      });
      await prisma.outlierPost.create({
        data: {
          captionExcerpt: `Caption of ${name}`,
          countsReadAt: NOW,
          creatorId: creator.id,
          externalId: name,
          format: 'video',
          medianViews: 10_000,
          outlierRatio: ratio,
          outlierTier: 'outlier',
          platform,
          publishedAt: new Date(NOW.getTime() - 5 * DAY_MS),
          rankRatio: ratio,
          sampleSize: 20,
          url: `https://example.test/${name}`,
          views: 10_000 * ratio,
        },
      });
      return {
        platform,
        post: { externalId: name, format: 'video', videoUrl },
      };
    }

    const listVideos = (prefix: string, count: number) =>
      Promise.all(
        Array.from({ length: count }, (_, index) =>
          listVideo(`${prefix}-${index}`),
        ),
      );
    const readBudget = () =>
      prisma.outlierAnalysisBudget.findUniqueOrThrow({
        where: { weekStart: startOfReadWeek(NOW) },
      });
    const claimMany = (prefix: string, count: number) =>
      Promise.all(
        Array.from({ length: count }, (_, index) =>
          budget.claim(
            {
              creatorId: 'c',
              externalId: `${prefix}-${index}`,
              platform: Platform.INSTAGRAM,
            },
            NOW,
          ),
        ),
      );

    it('never reserves past the weekly cost, however many claims overlap', async () => {
      const claims = await claimMany('cost', 60);

      const won = claims.filter(({ status }) => status === 'claimed');
      expect(won).toHaveLength(
        Math.floor(
          OUTLIER_ANALYSIS_WEEKLY_COST_USD / OUTLIER_ANALYSIS_MAX_CALL_USD,
        ) - 1,
      );
      expect(
        claims.filter(({ status }) => status === 'cost_stop'),
      ).toHaveLength(60 - won.length);
      const { claimed, spentUsd } = await readBudget();
      expect(claimed).toBe(won.length);
      expect(spentUsd.toNumber()).toBeCloseTo(
        won.length * OUTLIER_ANALYSIS_MAX_CALL_USD,
        6,
      );
      expect(spentUsd.toNumber()).toBeLessThanOrEqual(
        OUTLIER_ANALYSIS_WEEKLY_COST_USD,
      );
      expect(await prisma.outlierVideoAnalysis.count()).toBe(won.length);
    });

    it('never takes more than 35 videos in a week, however many claims overlap', async () => {
      await prisma.outlierAnalysisBudget.create({
        data: {
          claimed: 30,
          spentUsd: 0.09,
          weekStart: startOfReadWeek(NOW),
        },
      });

      const claims = await claimMany('cap', 40);

      expect(claims.filter(({ status }) => status === 'claimed')).toHaveLength(
        5,
      );
      expect(
        claims.filter(({ status }) => status === 'week_full'),
      ).toHaveLength(35);
      expect((await readBudget()).claimed).toBe(OUTLIER_ANALYSIS_WEEKLY_CAP);
    });

    it('watches each video once when runs overlap, and charges the week the real cost', async () => {
      const candidates = await listVideos('overlap', 4);

      await Promise.all(
        Array.from({ length: 5 }, () => analysis.run(candidates, () => NOW)),
      );
      await analysis.run(candidates, () => NOW);

      expect(calls).toBe(4);
      const { claimed, spentUsd } = await readBudget();
      expect(claimed).toBe(4);
      expect(spentUsd.toNumber()).toBeCloseTo(4 * 0.0035, 6);
    });

    it('stays under the weekly cost when every call costs the most it can', async () => {
      respond = () => ({
        content: JSON.stringify(ANSWER),
        cost: OUTLIER_ANALYSIS_MAX_CALL_USD,
      });
      const candidates = await listVideos('worst', 21);

      for (let day = 0; day < 4; day += 1) {
        await analysis.run(candidates, () => NOW);
      }

      const { spentUsd } = await readBudget();
      expect(calls).toBe(16);
      expect(spentUsd.toNumber()).toBeLessThanOrEqual(
        OUTLIER_ANALYSIS_WEEKLY_COST_USD,
      );
      expect(logger.error).toHaveBeenLastCalledWith(
        'Outlier video analysis stopped on cost',
        { reason: 'cost_stop' },
      );
    });

    it('stays within the week even if its last call costs twice the maximum', async () => {
      await prisma.outlierAnalysisBudget.create({
        data: {
          claimed: 20,
          spentUsd:
            OUTLIER_ANALYSIS_WEEKLY_COST_USD -
            2 * OUTLIER_ANALYSIS_MAX_CALL_USD,
          weekStart: startOfReadWeek(NOW),
        },
      });
      respond = () => ({
        content: JSON.stringify(ANSWER),
        cost: 2 * OUTLIER_ANALYSIS_MAX_CALL_USD,
      });

      await analysis.run(await listVideos('last', 3), () => NOW);

      expect(calls).toBe(1);
      expect((await readBudget()).spentUsd.toNumber()).toBeCloseTo(
        OUTLIER_ANALYSIS_WEEKLY_COST_USD,
        6,
      );
    });

    it('sends the price and answer limits the reservation is worked out from', async () => {
      await analysis.run([await listVideo('limits')], () => NOW);

      expect(requests).toEqual([
        expect.objectContaining({
          maxOutputTokens: OUTLIER_ANALYSIS_MAX_OUTPUT_TOKENS,
          maxPrice: OUTLIER_ANALYSIS_MAX_PRICE,
        }),
      ]);
    });

    it('pays nothing when the file is not the one that was measured', async () => {
      sizeBytes = 6;
      await analysis.run([await listVideo('swapped')], () => NOW);
      expect(calls).toBe(0);
    });

    it('takes the best videos first and at most a fifth of the week a day', async () => {
      const weak = await listVideo('weak', { ratio: 3 });
      const strong = await Promise.all(
        Array.from({ length: 7 }, (_, index) =>
          listVideo(`strong-${index}`, { ratio: 20 + index }),
        ),
      );

      await analysis.run([weak, ...strong], () => NOW);

      expect(calls).toBe(7);
      expect(
        await prisma.outlierVideoAnalysis.count({
          where: { externalId: 'weak' },
        }),
      ).toBe(0);
    });

    it('spends one call on a bad answer, says not analysed and never tries again', async () => {
      respond = () => ({ content: '{"format":"made_up"}', cost: 0.002 });
      const candidate = await listVideo('bad-answer');

      await analysis.run([candidate], () => NOW);
      await analysis.run([candidate], () => NOW);

      expect(calls).toBe(1);
      const { docs, formats } = await library.listOutlierPage({}, NOW);
      expect(docs[0]?.breakdown).toMatchObject({
        format: null,
        guess: null,
        seen: null,
        status: 'not_analysed',
      });
      expect(formats).toEqual({ analysedCount: 0, groups: [] });
      expect((await readBudget()).spentUsd.toNumber()).toBeCloseTo(0.002, 6);
    });

    it('keeps the full reservation when the supplier fails or names no cost, and stops the day on a failure', async () => {
      respond = () => ({ content: JSON.stringify(ANSWER) });
      await analysis.run([await listVideo('no-cost')], () => NOW);
      expect((await readBudget()).spentUsd.toNumber()).toBe(
        OUTLIER_ANALYSIS_MAX_CALL_USD,
      );

      respond = () => {
        throw new Error('supplier is down');
      };
      await analysis.run(await listVideos('down', 3), () => NOW);

      expect(calls).toBe(2);
      expect((await readBudget()).spentUsd.toNumber()).toBe(
        2 * OUTLIER_ANALYSIS_MAX_CALL_USD,
      );
    });

    it('stops for good and says so when a call costs more than planned', async () => {
      respond = () => ({ content: JSON.stringify(ANSWER), cost: 0.03 });
      await analysis.run(await listVideos('dear', 3), () => NOW);
      expect(calls).toBe(1);
      expect(logger.error).toHaveBeenCalledWith(
        'Outlier video analysis cost more than planned',
        { costUsd: 0.03, plannedMaxUsd: OUTLIER_ANALYSIS_MAX_CALL_USD },
      );

      // Removing the creator deletes the video's row, never the stop.
      const paid = await prisma.outlierVideoAnalysis.findFirstOrThrow();
      await library.removeCreator({
        handle: paid.externalId,
        platform: Platform.INSTAGRAM,
      });

      const nextWeek = new Date(NOW.getTime() + 7 * DAY_MS);
      await analysis.run(await listVideos('later', 2), () => nextWeek);
      expect(calls).toBe(1);
      expect(logger.error).toHaveBeenLastCalledWith(
        'Outlier video analysis stopped on cost',
        { reason: 'cost_overrun' },
      );
    });

    it('pays nothing for a TikTok video, a missing link or a video that is too long', async () => {
      const tiktok = await listVideo('tiktok', { platform: Platform.TIKTOK });
      const withheld = await listVideo('withheld', { videoUrl: null });
      await analysis.run([tiktok, withheld], () => NOW);
      expect(openedFiles).toEqual([]);

      durationSeconds = 91;
      await analysis.run([await listVideo('long')], () => NOW);

      expect(calls).toBe(0);
      const rows = await prisma.outlierVideoAnalysis.findMany({
        orderBy: { externalId: 'asc' },
        select: { externalId: true, failureReason: true, status: true },
      });
      expect(rows).toEqual([
        {
          externalId: 'long',
          failureReason: 'too_long',
          status: 'not_analysed',
        },
        {
          externalId: 'withheld',
          failureReason: 'no_file',
          status: 'not_analysed',
        },
      ]);
      expect(await prisma.outlierAnalysisBudget.count()).toBe(0);
    });

    it('tries a failed download again after a later read', async () => {
      const candidate = await listVideo('flaky');
      vi.mocked(readAssessmentMedia).mockRejectedValueOnce(new Error('gone'));
      await analysis.run([candidate], () => NOW);
      expect(calls).toBe(0);

      await analysis.run([candidate], () => NOW);
      expect(calls).toBe(1);
    });

    it('ends a claim whose run died and leaves its cost spent', async () => {
      await claimMany('died', 1);
      await prisma.outlierVideoAnalysis.updateMany({
        data: { createdAt: new Date(NOW.getTime() - DAY_MS) },
      });

      await analysis.run([], () => NOW);

      expect(
        await prisma.outlierVideoAnalysis.findFirstOrThrow(),
      ).toMatchObject({
        failureReason: 'interrupted',
        status: 'not_analysed',
      });
      expect((await readBudget()).spentUsd.toNumber()).toBe(
        OUTLIER_ANALYSIS_MAX_CALL_USD,
      );
    });

    it('groups formats by at least 3 creators and filters the list by format', async () => {
      await analysis.run(await listVideos('demo', 3), () => NOW);
      respond = () => ({
        content: JSON.stringify({ ...ANSWER, format: 'skit' }),
        cost: 0.003,
      });
      await analysis.run(await listVideos('skit', 2), () => NOW);
      await listVideo('unwatched');

      const page = await library.listOutlierPage({ niche: ['ai'] }, NOW);
      expect(page.totalDocs).toBe(6);
      expect(page.formats.analysedCount).toBe(5);
      expect(page.formats.groups).toHaveLength(1);
      expect(page.formats.groups[0]).toMatchObject({
        creatorCount: 3,
        format: 'demo',
        medianMultiple: 5,
      });
      expect(page.formats.groups[0]?.examples).toHaveLength(3);
      expect(
        page.docs.find(({ externalId }) => externalId === 'unwatched')
          ?.breakdown,
      ).toBeNull();

      const skits = await library.listOutlierPage(
        { search: 'caption', videoFormat: ['skit'] },
        NOW,
      );
      expect(skits.docs.map(({ externalId }) => externalId).sort()).toEqual([
        'skit-0',
        'skit-1',
      ]);
      const none = await library.listOutlierPage(
        { videoFormat: ['interview'] },
        NOW,
      );
      expect(none.totalDocs).toBe(0);
    });

    it('erases old text but keeps the row, and deletes everything of a removed creator', async () => {
      const candidates = await listVideos('keep', 2);
      await analysis.run(candidates, () => NOW);

      await library.removeCreator({
        handle: 'keep-0',
        platform: Platform.INSTAGRAM,
      });
      expect(
        await prisma.outlierVideoAnalysis.findMany({
          select: { externalId: true },
        }),
      ).toEqual([{ externalId: 'keep-1' }]);

      await library.enforceRetention(new Date(NOW.getTime() + 46 * DAY_MS));
      expect(
        await prisma.outlierVideoAnalysis.findFirstOrThrow(),
      ).toMatchObject({
        externalId: 'keep-1',
        guess: null,
        seen: null,
        status: 'analysed',
      });
    });

    it('keeps nothing when the creator is removed while the video is watched', async () => {
      const candidate = await listVideo('leaving');
      const creator = await prisma.outlierCreator.findFirstOrThrow();
      const claim = await budget.claim(
        {
          creatorId: creator.id,
          externalId: candidate.post.externalId,
          platform: Platform.INSTAGRAM,
        },
        NOW,
      );
      if (claim.status !== 'claimed') throw new Error('claim expected');
      await prisma.outlierCreator.update({
        data: { status: 'removed' },
        where: { id: creator.id },
      });

      await budget.finish(
        claim.id,
        { reason: 'unreadable', status: 'not_analysed' },
        0.003,
        NOW,
      );

      expect(await prisma.outlierVideoAnalysis.count()).toBe(0);
      expect((await readBudget()).spentUsd.toNumber()).toBeCloseTo(0.003, 6);
    });
  },
);
