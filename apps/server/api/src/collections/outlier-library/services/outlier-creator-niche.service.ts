import { OUTLIER_NICHE_MODEL_DAILY_CAP } from '@api/collections/outlier-library/outlier-library-weekly-read.constants';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import {
  OUTLIER_NICHES,
  OUTLIER_POSTED_BY,
  type OutlierLibraryPostInput,
  type OutlierNiche,
  type OutlierPostedBy,
} from '@genfeedai/contracts/interfaces';
import { classifyOutlierNiche } from '@genfeedai/helpers';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const PROMPT_CAPTIONS = 5;
const PROMPT_CAPTION_LENGTH = 140;
const PROMPT_HASHTAGS = 15;
const NO_NICHE = 'none';
/** The model thinks before it answers, and its thinking counts here too. */
const ANSWER_MAX_TOKENS = 500;

export type OutlierNicheOutcome = 'seed' | 'rules' | 'model' | 'none';

function startOfUtcDay(now: Date): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

export interface OutlierCreatorAnswer {
  niche: OutlierNiche | null;
  postedBy: OutlierPostedBy;
}

/**
 * What a model answer such as `pets, brand` says, or null when it does not
 * hold both words. A cut-off answer must never be kept as "no niche".
 */
export function readCreatorAnswer(
  answer: unknown,
): OutlierCreatorAnswer | null {
  if (typeof answer !== 'string') {
    return null;
  }
  const words = answer.toLowerCase().match(/[a-z]+/g) ?? [];
  const niche = OUTLIER_NICHES.find((value) => value === words[0]) ?? null;
  const postedBy = OUTLIER_POSTED_BY.find((value) => value === words[1]);
  return words.length === 2 && postedBy && (niche || words[0] === NO_NICHE)
    ? { niche, postedBy }
    : null;
}

/**
 * Gives a tracked creator a niche, and says whether the account is a creator
 * or a brand (#12356):
 * 1. the hand list always wins;
 * 2. a creator who has no niche yet gets one small model call for both, kept
 *    for good (even when the answer is no niche), under a daily cap and with
 *    one log line per call. A creator who has a niche is never asked;
 * 3. fixed rules over the hashtags of the creator's own posts decide the niche
 *    whenever they name one, whatever the model said.
 */
@Traced()
@Injectable()
export class OutlierCreatorNicheService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmDispatcherService,
    private readonly logger: LoggerService,
  ) {}

  async assign(
    creatorId: string,
    posts: readonly OutlierLibraryPostInput[],
    now: Date = new Date(),
  ): Promise<OutlierNicheOutcome> {
    const creator = await this.prisma.outlierCreator.findFirst({
      select: {
        displayName: true,
        handle: true,
        nicheSource: true,
        nicheTags: true,
        platform: true,
      },
      where: { id: creatorId, isDeleted: false, status: { not: 'removed' } },
    });
    if (!creator) {
      return 'none';
    }
    if (creator.nicheSource === 'seed') {
      return 'seed';
    }

    const hashtags = posts.flatMap((post) => [...(post.hashtags ?? [])]);
    const ruled = classifyOutlierNiche(hashtags);
    const hasAnswer =
      creator.nicheSource === 'model' || creator.nicheTags.length > 0;
    const answer = hasAnswer
      ? null
      : await this.ask(creatorId, creator, posts, hashtags, now);

    if (ruled) {
      if (creator.nicheSource !== 'rules' || creator.nicheTags[0] !== ruled) {
        await this.store(creatorId, {
          niche: ruled,
          postedBy: answer?.postedBy,
          source: 'rules',
        });
      }
      return 'rules';
    }
    if (answer) {
      await this.store(creatorId, { ...answer, source: 'model' });
      return 'model';
    }
    return creator.nicheSource === 'model' || creator.nicheSource === 'rules'
      ? creator.nicheSource
      : 'none';
  }

  /** The model's answer, or null when it was not asked or gave none to keep. */
  private async ask(
    creatorId: string,
    creator: { displayName: string | null; handle: string; platform: string },
    posts: readonly OutlierLibraryPostInput[],
    hashtags: readonly string[],
    now: Date,
  ): Promise<OutlierCreatorAnswer | null> {
    const captions = posts
      .map((post) => post.caption?.replace(/\s+/g, ' ').trim())
      .filter((caption): caption is string => Boolean(caption))
      .slice(0, PROMPT_CAPTIONS)
      .map((caption) => caption.slice(0, PROMPT_CAPTION_LENGTH));
    const tags = [...new Set(hashtags)].slice(0, PROMPT_HASHTAGS);
    if (captions.length === 0 && tags.length === 0) {
      return null;
    }

    const askedToday = await this.prisma.outlierCreator.count({
      where: { nicheCheckedAt: { gte: startOfUtcDay(now) } },
    });
    if (askedToday >= OUTLIER_NICHE_MODEL_DAILY_CAP) {
      this.logger.warn('Outlier niche model cap reached', {
        cap: OUTLIER_NICHE_MODEL_DAILY_CAP,
        creatorId,
      });
      return null;
    }
    // Before the call, so one that fails still counts against the cap.
    // sql-risk-audit: ignore bulk-write-tenant-review -- Outlier creators are platform-wide rows with no tenant column; the write is keyed on one creator id.
    await this.prisma.outlierCreator.updateMany({
      data: { nicheCheckedAt: now },
      where: { id: creatorId, status: { not: 'removed' } },
    });

    try {
      const response = await this.llm.chatCompletion({
        max_tokens: ANSWER_MAX_TOKENS,
        messages: [
          {
            content: [
              'Describe a social media account with exactly two words, separated by a comma.',
              `First, its niche: one word from this list, or "${NO_NICHE}": ${OUTLIER_NICHES.join(', ')}.`,
              'Second, who posts from it: "creator" for a person or a fan page, "brand" for a company, shop, product or publication.',
              'Example: pets, creator',
            ].join('\n'),
            role: 'system',
          },
          {
            content: JSON.stringify({
              captions,
              handle: creator.handle,
              hashtags: tags,
              name: creator.displayName ?? undefined,
            }),
            role: 'user',
          },
        ],
        model: LLM_DEFAULTS.fastText,
        reasoning: { effort: 'low' },
      });
      const answer = readCreatorAnswer(response.choices?.[0]?.message?.content);
      if (!answer) {
        throw new Error('unreadable answer');
      }
      this.logger.log('Outlier niche from model', {
        creatorId,
        niche: answer.niche ?? NO_NICHE,
        platform: creator.platform,
        postedBy: answer.postedBy,
      });
      return answer;
    } catch (error: unknown) {
      // Not kept: the creator is asked again on a later day.
      this.logger.warn('Outlier niche model call failed', {
        creatorId,
        error: error instanceof Error ? error.message : 'unknown',
      });
      return null;
    }
  }

  private async store(
    creatorId: string,
    result: {
      niche: OutlierNiche | null;
      postedBy?: OutlierPostedBy;
      source: 'rules' | 'model';
    },
  ): Promise<void> {
    // sql-risk-audit: ignore bulk-write-tenant-review -- Outlier creators are platform-wide rows with no tenant column; the write is keyed on one creator id.
    await this.prisma.outlierCreator.updateMany({
      data: {
        nicheSource: result.source,
        nicheTags: result.niche ? [result.niche] : [],
        postedBy: result.postedBy,
      },
      // A hand-listed niche is never overwritten.
      where: {
        id: creatorId,
        OR: [{ nicheSource: null }, { nicheSource: { not: 'seed' } }],
      },
    });
  }
}
