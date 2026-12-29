import {
  assembleStoryboardLongFormDraft,
  buildStoryboardLongFormDraftMessages,
  type StoryboardLongFormDraftRequest,
  storyboardLongFormDraftOutputSchema,
} from '@api/collections/content-runs/services/storyboard-long-form-draft';
import {
  applyStoryboardLongFormTranslation,
  buildStoryboardLongFormTranslationMessages,
  type StoryboardLongFormTranslationRequest,
  storyboardLongFormTranslationOutputSchema,
} from '@api/collections/content-runs/services/storyboard-long-form-translation';
import {
  assembleStoryboardDraft,
  buildStoryboardDraftMessages,
  fitStoryboardSectionLabels,
  type StoryboardDraftActor,
  StoryboardDraftOutputError,
  type StoryboardDraftRequest,
  storyboardDraftOutputSchema,
  storyboardMaxShots,
  storyboardShotCountRule,
} from '@api/collections/content-runs/services/storyboard-plan-draft';
import {
  assembleStoryboardSlideshowDraft,
  buildStoryboardSlideshowDraftMessages,
  type StoryboardSlideshowDraftRequest,
  storyboardSlideshowDraftOutputSchema,
} from '@api/collections/content-runs/services/storyboard-slideshow-draft';
import { brandContextBudgetForModel } from '@api/services/agent-context-assembly/brand-context-budget.util';
import { briefFallbackNotice } from '@api/services/harness/harness-brief.util';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import {
  buildStructuredResponseFormat,
  toStructuredJsonSchema,
} from '@api/services/integrations/llm/structured-output.util';
import { OpenRouterService } from '@api/services/integrations/openrouter/services/openrouter.service';
import type { StoryboardPlan } from '@genfeedai/contracts/api-types/contracts/storyboard-plan.contract';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { z } from 'zod';

/**
 * Context window of `LLM_DEFAULTS.productTextFallback` (Gemini 4 Hydrogen), 1,048,576
 * tokens per OpenRouter's model list. It sets how much brand brief a plan may be
 * written against.
 */
const STORYBOARD_MODEL_CONTEXT_TOKENS = 1_048_576;
const STORYBOARD_BRIEF_CHARACTER_BUDGET = brandContextBudgetForModel(
  STORYBOARD_MODEL_CONTEXT_TOKENS,
);

const RETRYABLE_MESSAGE =
  'The storyboard draft could not be generated. Nothing was changed; try again.';

export const STORYBOARD_BRAND_CONTEXT_UNAVAILABLE =
  'Brand context is unavailable for this storyboard. Nothing was changed; try again.';

/** A drafted plan; `notice` is set when it used the default packs, not the brand's rules. */
export interface StoryboardDraftResult {
  notice?: string;
  plan: StoryboardPlan;
}

const withNotice = (
  plan: StoryboardPlan,
  notice: string | undefined,
): StoryboardDraftResult => ({ ...(notice ? { notice } : {}), plan });

@Traced()
@Injectable()
export class StoryboardPlanDraftService {
  constructor(
    private readonly harness: HarnessGenerationService,
    private readonly openrouter: OpenRouterService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * The composed harness brief (org directive, brand voice, guardrails,
   * criteria, examples) the plan is written against. Reference sections
   * (style references, research, avoid examples, signals) are dropped to fit
   * the budget. A plan is never drafted without the brief: a missing, empty or
   * still over-budget brief is a retryable 503 before any model call, and a
   * brand access refusal passes through.
   */
  private async resolveHarnessBrief(
    request: StoryboardDraftActor & { brief: string },
    contentType: 'post' | 'video-script' = 'video-script',
  ): Promise<{ notice?: string; text: string }> {
    const brief = await this.harness.resolveTextBrief({
      brandId: request.brandId,
      contentType,
      includeContentMemory: true,
      objective: 'retention',
      organizationId: request.organizationId,
      topic: request.brief,
      userId: request.userId,
    });
    const formattedBrief = this.harness
      .formatBriefWithinBudget(brief, STORYBOARD_BRIEF_CHARACTER_BUDGET)
      .trim();
    if (
      !brief ||
      !formattedBrief ||
      formattedBrief.length > STORYBOARD_BRIEF_CHARACTER_BUDGET
    ) {
      this.logger.warn(`${this.constructor.name} harness brief unavailable`, {
        brandId: request.brandId,
        budget: STORYBOARD_BRIEF_CHARACTER_BUDGET,
        formattedLength: formattedBrief.length,
        organizationId: request.organizationId,
      });
      throw new ServiceUnavailableException(
        STORYBOARD_BRAND_CONTEXT_UNAVAILABLE,
      );
    }
    const notice = briefFallbackNotice(brief);
    return { ...(notice ? { notice } : {}), text: formattedBrief };
  }

  /**
   * Ask the model for a plan and fit it to the video model's durations and the
   * runtime budget. Throws a retryable 503 when the model fails or answers with
   * something that cannot be a plan, so the caller never saves a partial result.
   */
  async draft(request: StoryboardDraftRequest): Promise<StoryboardDraftResult> {
    const maxShots = storyboardMaxShots(
      request.model.supportedDurationsSeconds,
      request.runtimeBudgetSeconds,
    );
    if (maxShots < 1)
      throw new ConflictException(
        'The runtime budget is too short for one shot with the selected video model. Increase the runtime budget.',
      );
    if (request.shotCount !== undefined && request.shotCount > maxShots)
      throw new ConflictException(
        `${request.shotCount} shots do not fit: at most ${maxShots} fit the ${request.runtimeBudgetSeconds} second runtime budget with the selected video model. Ask for fewer shots or increase the runtime budget.`,
      );
    const { notice, text: harnessBrief } =
      await this.resolveHarnessBrief(request);
    const messages = buildStoryboardDraftMessages(request, harnessBrief);
    const responseFormat = buildStructuredResponseFormat(
      'storyboard_plan_draft',
      toStructuredJsonSchema(storyboardDraftOutputSchema),
    );
    try {
      const parseDraft = async (
        attemptMessages: typeof messages,
      ): Promise<StoryboardDraftResult> => {
        const response = await this.openrouter.chatCompletion({
          // First-party OpenRouter calls send `zdr: true`, so only a model with
          // a zero-data-retention endpoint can serve them.
          // This model reasons by default, so leave headroom in max_tokens.
          model: LLM_DEFAULTS.productTextFallback,
          max_tokens: 8192,
          messages: attemptMessages,
          response_format: responseFormat,
        });
        const output = storyboardDraftOutputSchema.parse(
          fitStoryboardSectionLabels(
            JSON.parse(response.choices[0]?.message.content ?? ''),
          ),
        );
        return withNotice(assembleStoryboardDraft(request, output), notice);
      };

      try {
        return await parseDraft(messages);
      } catch (firstError: unknown) {
        if (!this.isInvalidOutputError(firstError)) {
          throw firstError;
        }
        return await parseDraft([
          ...messages,
          {
            content: `Your previous response did not match the required JSON schema (return ${storyboardShotCountRule(request)}, with all required fields valid). Return a complete, valid JSON object.`,
            role: 'user',
          },
        ]);
      }
    } catch (error: unknown) {
      return this.fail(error);
    }
  }

  /**
   * Ask the model for a slideshow: ordered slide descriptions and the post
   * caption (#8896). Same retry contract as `draft`: nothing is saved on
   * failure.
   */
  async draftSlideshow(
    request: StoryboardSlideshowDraftRequest,
  ): Promise<StoryboardDraftResult> {
    const { notice, text: harnessBrief } = await this.resolveHarnessBrief(
      request,
      'post',
    );
    try {
      const response = await this.openrouter.chatCompletion({
        model: LLM_DEFAULTS.productTextFallback,
        max_tokens: 8192,
        messages: buildStoryboardSlideshowDraftMessages(request, harnessBrief),
        response_format: buildStructuredResponseFormat(
          'storyboard_slideshow_draft',
          toStructuredJsonSchema(storyboardSlideshowDraftOutputSchema),
        ),
      });
      const output = storyboardSlideshowDraftOutputSchema.parse(
        fitStoryboardSectionLabels(
          JSON.parse(response.choices[0]?.message.content ?? ''),
        ),
      );
      return withNotice(
        assembleStoryboardSlideshowDraft(request, output),
        notice,
      );
    } catch (error: unknown) {
      return this.fail(error);
    }
  }

  /**
   * Ask the model for a long-form script: narration segments with B-roll
   * cutaways over one presenter (#8218). Same retry contract as `draft`.
   */
  async draftLongForm(
    request: StoryboardLongFormDraftRequest,
  ): Promise<StoryboardDraftResult> {
    const { notice, text: harnessBrief } =
      await this.resolveHarnessBrief(request);
    try {
      const response = await this.openrouter.chatCompletion({
        model: LLM_DEFAULTS.productTextFallback,
        // A ten minute script is about 7,000 characters of narration plus
        // cutaway briefs; leave headroom for reasoning.
        max_tokens: 32_768,
        messages: buildStoryboardLongFormDraftMessages(request, harnessBrief),
        response_format: buildStructuredResponseFormat(
          'storyboard_long_form_draft',
          toStructuredJsonSchema(storyboardLongFormDraftOutputSchema),
        ),
      });
      const output = storyboardLongFormDraftOutputSchema.parse(
        fitStoryboardSectionLabels(
          JSON.parse(response.choices[0]?.message.content ?? ''),
        ),
      );
      return withNotice(
        assembleStoryboardLongFormDraft(request, output),
        notice,
      );
    } catch (error: unknown) {
      return this.fail(error);
    }
  }

  /**
   * Translate a long-form script line by line for a copy in another language
   * (#8226). Same retry contract as `draft`: nothing is saved on failure.
   */
  async translateLongForm(
    request: StoryboardLongFormTranslationRequest,
  ): Promise<StoryboardPlan> {
    try {
      const response = await this.openrouter.chatCompletion({
        model: LLM_DEFAULTS.productTextFallback,
        max_tokens: 32_768,
        messages: buildStoryboardLongFormTranslationMessages(request),
        response_format: buildStructuredResponseFormat(
          'storyboard_long_form_translation',
          toStructuredJsonSchema(storyboardLongFormTranslationOutputSchema),
        ),
      });
      const output = storyboardLongFormTranslationOutputSchema.parse(
        fitStoryboardSectionLabels(
          JSON.parse(response.choices[0]?.message.content ?? ''),
        ),
      );
      return applyStoryboardLongFormTranslation(request.plan, output);
    } catch (error: unknown) {
      return this.fail(error);
    }
  }

  private isInvalidOutputError(error: unknown): boolean {
    return (
      error instanceof StoryboardDraftOutputError ||
      error instanceof SyntaxError ||
      error instanceof z.ZodError
    );
  }

  private fail(error: unknown): never {
    if (error instanceof ConflictException) throw error;
    this.logger.error(
      'Storyboard plan draft failed',
      error,
      this.isInvalidOutputError(error)
        ? { reason: 'invalid_output' }
        : { reason: 'provider_error' },
    );
    throw new ServiceUnavailableException(RETRYABLE_MESSAGE);
  }
}
