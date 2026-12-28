import {
  OUTLIER_ANALYSIS_DAILY_CAP,
  OUTLIER_ANALYSIS_DAILY_FILE_CAP,
  OUTLIER_ANALYSIS_MAX_CALL_USD,
  OUTLIER_ANALYSIS_MAX_OUTPUT_TOKENS,
  OUTLIER_ANALYSIS_MAX_PRICE,
  OUTLIER_ANALYSIS_MAX_SECONDS,
  OUTLIER_ANALYSIS_PLATFORMS,
} from '@api/collections/outlier-library/outlier-library-weekly-read.constants';
import type {
  OutlierAnalysisCandidate,
  OutlierAnalysisOutcome,
  OutlierAnalysisTotals,
} from '@api/collections/outlier-library/outlier-video-analysis.types';
import {
  OUTLIER_VIDEO_INSTRUCTIONS,
  outlierVideoAnswerSchema,
  readOutlierVideoAnswer,
} from '@api/collections/outlier-library/outlier-video-breakdown.util';
import { OutlierAnalysisBudgetService } from '@api/collections/outlier-library/services/outlier-analysis-budget.service';
import { listedWhere } from '@api/collections/outlier-library/services/outlier-ranked-read';
import {
  MEDIA_ASSESSMENT_MAX_BYTES,
  readAssessmentMedia,
} from '@api/services/content-quality/media-assessment-bytes.util';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import { LlmStructuredOutputError } from '@api/services/integrations/llm/llm-structured-output.error';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { OUTLIER_VIDEO_ANALYSIS_MODEL_KEY } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const VIDEO_FORMATS = ['video', 'reel'];
const VIDEO_MIME = 'video/mp4';

interface ReadyVideo {
  dataUrl: string;
  durationSeconds: number;
}

/**
 * Watches the best of today's outlier videos once each (#12311). It runs right
 * after the creator reads and uses the file links those reads returned, so it
 * pays for no extra read. The file is held in memory for the call and dropped.
 *
 * A video gets one paid call for good. Whatever cannot be read, or answered
 * without a doubt, ends as "not analysed" and never as made-up text.
 */
@Traced()
@Injectable()
export class OutlierVideoAnalysisService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly budget: OutlierAnalysisBudgetService,
    private readonly files: FilesClientService,
    private readonly llm: LlmDispatcherService,
    private readonly logger: LoggerService,
  ) {}

  async run(
    candidates: readonly OutlierAnalysisCandidate[],
    clock: () => Date,
  ): Promise<OutlierAnalysisTotals> {
    const totals: OutlierAnalysisTotals = { analysed: 0, notAnalysed: 0 };
    await this.budget.endInterrupted(clock());
    let paid = 0;
    let opened = 0;
    for (const video of await this.rank(candidates, clock())) {
      if (
        paid >= OUTLIER_ANALYSIS_DAILY_CAP ||
        opened >= OUTLIER_ANALYSIS_DAILY_FILE_CAP
      ) {
        break;
      }
      if (!video.videoUrl) {
        await this.budget.recordUnread(video, 'no_file', clock());
        totals.notAnalysed += 1;
        continue;
      }
      opened += 1;
      const file = await this.open(video.videoUrl, video.externalId);
      if (file === null) {
        continue;
      }
      if (typeof file === 'string') {
        await this.budget.recordUnread(video, file, clock());
        totals.notAnalysed += 1;
        continue;
      }

      const claim = await this.budget.claim(video, clock());
      if (claim.status === 'taken') {
        continue;
      }
      if (claim.status !== 'claimed') {
        this.logStop(claim.status);
        break;
      }
      paid += 1;
      const { costUsd, outcome } = await this.watch(file, video.captionExcerpt);
      await this.budget.finish(claim.id, outcome, costUsd, clock());
      if (costUsd !== null && costUsd > OUTLIER_ANALYSIS_MAX_CALL_USD) {
        this.logger.error('Outlier video analysis cost more than planned', {
          costUsd,
          plannedMaxUsd: OUTLIER_ANALYSIS_MAX_CALL_USD,
        });
        break;
      }
      if (outcome.status === 'analysed') {
        totals.analysed += 1;
        continue;
      }
      totals.notAnalysed += 1;
      if (outcome.reason === 'provider_failed') {
        // The next call would most likely fail and be charged to the week too.
        break;
      }
    }
    if (totals.analysed + totals.notAnalysed > 0) {
      this.logger.log('Outlier videos analysed', { ...totals });
    }
    return totals;
  }

  /** Today's listed videos nobody has tried, in the list's own order. */
  private async rank(
    candidates: readonly OutlierAnalysisCandidate[],
    now: Date,
  ) {
    const links = new Map(
      candidates
        .filter(
          ({ platform, post }) =>
            OUTLIER_ANALYSIS_PLATFORMS.includes(platform) &&
            VIDEO_FORMATS.includes(post.format ?? ''),
        )
        .map(({ platform, post }) => [
          `${platform}:${post.externalId}`,
          { externalId: post.externalId, platform, url: post.videoUrl ?? null },
        ]),
    );
    if (links.size === 0) {
      return [];
    }
    const OR = [...links.values()].map(({ externalId, platform }) => ({
      externalId,
      platform,
    }));
    const [posts, known] = await Promise.all([
      this.prisma.outlierPost.findMany({
        orderBy: [{ rankRatio: 'desc' }, { views: 'desc' }, { id: 'asc' }],
        select: {
          captionExcerpt: true,
          creatorId: true,
          externalId: true,
          platform: true,
        },
        take: links.size,
        where: { ...listedWhere({}, now), OR },
      }),
      this.prisma.outlierVideoAnalysis.findMany({
        select: { externalId: true, platform: true },
        take: links.size,
        where: { OR },
      }),
    ]);
    const tried = new Set(
      known.map(({ externalId, platform }) => `${platform}:${externalId}`),
    );
    return posts.flatMap((post) => {
      const key = `${post.platform}:${post.externalId}`;
      return tried.has(key)
        ? []
        : [{ ...post, videoUrl: links.get(key)?.url ?? null }];
    });
  }

  /**
   * The video ready to send, the reason it never can be, or null when the
   * download failed and the next weekly read may bring a working link.
   */
  private async open(
    url: string,
    externalId: string,
  ): Promise<ReadyVideo | string | null> {
    try {
      const { durationSeconds, sizeBytes } = await this.files.probeMediaFromUrl(
        url,
        'video',
      );
      if (durationSeconds === null) {
        return 'unreadable_file';
      }
      if (durationSeconds > OUTLIER_ANALYSIS_MAX_SECONDS) {
        return 'too_long';
      }
      if ((sizeBytes ?? 0) > MEDIA_ASSESSMENT_MAX_BYTES) {
        return 'too_large';
      }
      const { bytes, mimeType } = await readAssessmentMedia(url);
      if (bytes.length !== sizeBytes) {
        // The length was measured on another file, so the cost is unknown.
        throw new Error('The file changed after it was measured');
      }
      return mimeType === VIDEO_MIME
        ? {
            dataUrl: `data:${mimeType};base64,${bytes.toString('base64')}`,
            durationSeconds,
          }
        : 'unsupported_file';
    } catch (error: unknown) {
      this.logger.warn('Outlier video could not be downloaded', {
        error: error instanceof Error ? error.message : 'unknown',
        externalId,
      });
      return null;
    }
  }

  private async watch(
    file: ReadyVideo,
    caption: string | null,
  ): Promise<{ costUsd: number | null; outcome: OutlierAnalysisOutcome }> {
    let costUsd: number | null = null;
    try {
      const answer = await this.llm.completeMediaStructured({
        instructions: OUTLIER_VIDEO_INSTRUCTIONS,
        maxAttempts: 1,
        maxOutputTokens: OUTLIER_ANALYSIS_MAX_OUTPUT_TOKENS,
        maxPrice: OUTLIER_ANALYSIS_MAX_PRICE,
        media: { type: 'input_video', video_url: file.dataUrl },
        model: OUTLIER_VIDEO_ANALYSIS_MODEL_KEY,
        onAttempt: (response) => {
          const cost = response.usage?.cost;
          costUsd =
            typeof cost === 'number' && Number.isFinite(cost) && cost > 0
              ? cost
              : null;
        },
        prompt: `The video is ${Math.ceil(file.durationSeconds)} seconds long.`,
        schema: outlierVideoAnswerSchema,
        schemaName: 'outlier_video_breakdown',
      });
      const breakdown = readOutlierVideoAnswer(answer, {
        caption,
        durationSeconds: file.durationSeconds,
      });
      return {
        costUsd,
        outcome: breakdown
          ? { ...breakdown, status: 'analysed' }
          : {
              reason: answer.isReadable ? 'rejected_answer' : 'unreadable',
              status: 'not_analysed',
            },
      };
    } catch (error: unknown) {
      const isBadAnswer = error instanceof LlmStructuredOutputError;
      this.logger.warn('Outlier video analysis failed', {
        error: error instanceof Error ? error.message : 'unknown',
      });
      return {
        costUsd,
        outcome: {
          reason: isBadAnswer ? 'invalid_answer' : 'provider_failed',
          status: 'not_analysed',
        },
      };
    }
  }

  /** The video limit is the plan working; a cost stop needs a person. */
  private logStop(reason: 'week_full' | 'cost_stop' | 'cost_overrun'): void {
    if (reason === 'week_full') {
      this.logger.log('Outlier video analysis reached its weekly limit');
      return;
    }
    this.logger.error('Outlier video analysis stopped on cost', { reason });
  }
}
