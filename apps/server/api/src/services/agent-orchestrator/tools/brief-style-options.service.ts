import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { WhatWorkedService } from '@api/collections/posts/services/what-worked.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import {
  findLookVocabulary,
  hasNamedStyle,
  isLookTerm,
} from '@api/services/prompt-enhancement/production-vocabulary.util';
import {
  BRIEF_STYLE_NONE,
  type BriefFormat,
  WHAT_WORKED_DEFAULT_PERIOD_DAYS,
} from '@genfeedai/contracts/constants';
import { findProductionVocabularyTerm } from '@genfeedai/contracts/constants/production-vocabulary.constant';
import type {
  AgentBriefCardAction,
  AgentBriefScene,
  AgentBriefStyleOption,
  GenerationHarnessReceipt,
  ProductionVocabularyTerm,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Logger } from '@nestjs/common';

const CANDIDATE_POSTS = 12;
const MAX_OPTIONS = 3;
/** One look is not a choice. */
const MIN_OPTIONS = 2;
const MAX_TERMS = 4;
const MAX_STYLE_CHARS = 120;

export interface BriefStyleRequest {
  brandId?: string;
  format: BriefFormat;
  hasReference: boolean;
  hook: string;
  scenes: readonly AgentBriefScene[];
  /** What the person named or picked, or `none`. */
  style?: string;
}

interface BriefStyleOptionsQuery {
  brandId: string;
  format: BriefFormat;
  organizationId: string;
}

function readLookTerms(
  receipt: GenerationHarnessReceipt | null | undefined,
): string[] {
  if (!receipt) return [];
  // Receipts saved before the vocabulary existed still hold the prompt.
  const terms: ProductionVocabularyTerm[] = receipt.vocabulary
    ? receipt.vocabulary.flatMap(({ termId }) => {
        const term = findProductionVocabularyTerm(termId);
        return term ? [term] : [];
      })
    : findLookVocabulary(receipt.enhancedPrompt ?? '');
  return terms
    .filter(isLookTerm)
    .slice(0, MAX_TERMS)
    .map(({ name }) => name);
}

/**
 * Looks a person can pick for a brief, read from the brand's own best posts: a
 * real reference, never a made-up example. A video is offered only when its
 * look can be put in words, because it cannot itself be passed as a style
 * reference.
 */
@Traced()
@Injectable()
export class BriefStyleOptionsService {
  private readonly logger = new Logger(BriefStyleOptionsService.name);

  constructor(
    private readonly whatWorked: WhatWorkedService,
    private readonly ingredients: IngredientsService,
  ) {}

  /**
   * The look the person chose, or looks to choose from. Looks are offered only
   * when nobody named, attached or referenced one and a person is there to
   * choose.
   */
  async resolve(
    { brandId, format, hasReference, hook, scenes, style }: BriefStyleRequest,
    ctx: ToolExecutionContext,
  ): Promise<Pick<AgentBriefCardAction, 'style' | 'styleOptions'>> {
    if (style) {
      return style.toLowerCase() === BRIEF_STYLE_NONE
        ? {}
        : { style: style.slice(0, MAX_STYLE_CHARS) };
    }
    const isSettled =
      hasReference ||
      Boolean(ctx.attachmentUrls?.length) ||
      Boolean(ctx.isProactive) ||
      Boolean(ctx.strategyId);
    if (!brandId || isSettled) return {};
    const text = [
      hook,
      ...scenes.flatMap(({ description, title }) => [title, description ?? '']),
    ].join('\n');
    if (hasNamedStyle(text)) return {};
    const styleOptions = await this.read({
      brandId,
      format,
      organizationId: ctx.organizationId,
    });
    return styleOptions.length > 0 ? { styleOptions } : {};
  }

  /** Two or three distinct looks, or none. A failed read never stops a brief. */
  private async read(
    query: BriefStyleOptionsQuery,
  ): Promise<AgentBriefStyleOption[]> {
    try {
      const options = await this.collect(query);
      return options.length >= MIN_OPTIONS ? options : [];
    } catch (error) {
      this.logger.warn(
        `Could not read style options: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return [];
    }
  }

  private async collect(
    query: BriefStyleOptionsQuery,
  ): Promise<AgentBriefStyleOption[]> {
    const posts = await this.whatWorked.readOwn({
      brandId: query.brandId,
      format: query.format,
      limit: CANDIDATE_POSTS,
      organizationId: query.organizationId,
      periodDays: WHAT_WORKED_DEFAULT_PERIOD_DAYS,
    });
    const options: AgentBriefStyleOption[] = [];
    const seen = new Set<string>();
    for (const { media, platform, title } of posts) {
      if (options.length >= MAX_OPTIONS) break;
      if (!media || seen.has(media.ingredientId)) continue;
      seen.add(media.ingredientId);
      const asset = await this.ingredients.findOneSelect(
        {
          id: media.ingredientId,
          isDeleted: false,
          organizationId: query.organizationId,
        },
        { generationHarness: true, id: true },
      );
      if (!asset) continue;
      const terms = readLookTerms(
        asset.generationHarness as unknown as GenerationHarnessReceipt | null,
      );
      if (media.kind === 'video' && terms.length === 0) continue;
      const look = [...terms].sort().join('|');
      if (look && seen.has(look)) continue;
      if (look) seen.add(look);
      options.push({ media, platform, terms, title });
    }
    return options;
  }
}
