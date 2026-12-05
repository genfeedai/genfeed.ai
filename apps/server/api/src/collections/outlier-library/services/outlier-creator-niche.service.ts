import { OUTLIER_NICHE_MODEL_DAILY_CAP } from '@api/collections/outlier-library/outlier-library-weekly-read.constants';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import {
  OUTLIER_NICHES,
  type OutlierLibraryPostInput,
  type OutlierNiche,
} from '@genfeedai/contracts/interfaces';
import { classifyOutlierNiche } from '@genfeedai/helpers';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const PROMPT_CAPTIONS = 5;
const PROMPT_CAPTION_LENGTH = 140;
const PROMPT_HASHTAGS = 15;
const NOT_A_WORD = /[^a-z]/g;

export type OutlierNicheOutcome = 'seed' | 'rules' | 'model' | 'none';

function startOfUtcDay(now: Date): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

/** The niche key a model answer names, or null for anything else. */
export function readNicheAnswer(answer: unknown): OutlierNiche | null {
  if (typeof answer !== 'string') {
    return null;
  }
  const word = answer.toLowerCase().replace(NOT_A_WORD, '');
  return OUTLIER_NICHES.find((niche) => niche === word) ?? null;
}

/**
 * Gives a tracked creator a niche (#12356), in this order:
 * 1. the hand list, which always wins;
 * 2. fixed rules over the hashtags of the creator's own posts;
 * 3. only when the rules give nothing, one small model call for the creator,
 *    kept for good (even when the answer is no niche), under a daily cap and
 *    with one log line per call.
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
    if (ruled) {
      if (creator.nicheSource !== 'rules' || creator.nicheTags[0] !== ruled) {
        await this.store(creatorId, { niche: ruled, source: 'rules' });
      }
      return 'rules';
    }
    // The model has answered for this creator, even if the answer was none.
    if (creator.nicheSource === 'model') {
      return 'model';
    }

    const captions = posts
      .map((post) => post.caption?.replace(/\s+/g, ' ').trim())
      .filter((caption): caption is string => Boolean(caption))
      .slice(0, PROMPT_CAPTIONS)
      .map((caption) => caption.slice(0, PROMPT_CAPTION_LENGTH));
    const tags = [...new Set(hashtags)].slice(0, PROMPT_HASHTAGS);
    if (captions.length === 0 && tags.length === 0) {
      return 'none';
    }

    const askedToday = await this.prisma.outlierCreator.count({
      where: {
        nicheCheckedAt: { gte: startOfUtcDay(now) },
        nicheSource: 'model',
      },
    });
    if (askedToday >= OUTLIER_NICHE_MODEL_DAILY_CAP) {
      this.logger.warn('Outlier niche model cap reached', {
        cap: OUTLIER_NICHE_MODEL_DAILY_CAP,
        creatorId,
      });
      return 'none';
    }

    let niche: OutlierNiche | null;
    try {
      const response = await this.llm.chatCompletion({
        max_tokens: 8,
        messages: [
          {
            content: [
              'Pick the one niche that best describes a social media creator.',
              `Answer with exactly one word from this list, or "none": ${OUTLIER_NICHES.join(', ')}.`,
            ].join('\n'),
            role: 'system',
          },
          {
            content: JSON.stringify({ captions, hashtags: tags }),
            role: 'user',
          },
        ],
        model: LLM_DEFAULTS.fastText,
        temperature: 0,
      });
      niche = readNicheAnswer(response.choices?.[0]?.message?.content);
    } catch (error: unknown) {
      // Not kept: a failed call is tried again with the next read.
      this.logger.warn('Outlier niche model call failed', {
        creatorId,
        error: error instanceof Error ? error.message : 'unknown',
      });
      return 'none';
    }

    await this.store(creatorId, { checkedAt: now, niche, source: 'model' });
    this.logger.log('Outlier niche from model', {
      creatorId,
      niche: niche ?? 'none',
      platform: creator.platform,
    });
    return 'model';
  }

  private async store(
    creatorId: string,
    result: {
      checkedAt?: Date;
      niche: OutlierNiche | null;
      source: 'rules' | 'model';
    },
  ): Promise<void> {
    // sql-risk-audit: ignore bulk-write-tenant-review -- Outlier creators are platform-wide rows with no tenant column; the write is keyed on one creator id.
    await this.prisma.outlierCreator.updateMany({
      data: {
        ...(result.checkedAt ? { nicheCheckedAt: result.checkedAt } : {}),
        nicheSource: result.source,
        nicheTags: result.niche ? [result.niche] : [],
      },
      // A hand-listed niche is never overwritten.
      where: {
        id: creatorId,
        OR: [{ nicheSource: null }, { nicheSource: { not: 'seed' } }],
      },
    });
  }
}
