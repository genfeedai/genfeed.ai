import { createHash } from 'node:crypto';
import { CacheService } from '@api/services/cache/cache.service';
import type {
  PromptFit,
  PromptFitRequest,
} from '@api/services/router/interfaces/router.interfaces';
import { TypedDecisionService } from '@api/services/typed-decisions/typed-decision.service';
import { ModelCategory } from '@genfeedai/contracts';
import {
  MODEL_STRENGTH_DESCRIPTIONS,
  MODEL_STRENGTHS,
  type ModelStrength,
} from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

/** Stable telemetry key for shadow and agreement queries; never rename it. */
export const PROMPT_FIT_DECISION_POINT = 'model_router.prompt_fit';

/** The label for a prompt that calls for none of the model strengths. */
export const GENERAL_PROMPT_FIT = 'general';

type PromptFitLabel = ModelStrength | typeof GENERAL_PROMPT_FIT;

const PROMPT_FIT_OPTIONS: readonly PromptFitLabel[] = [
  ...MODEL_STRENGTHS,
  GENERAL_PROMPT_FIT,
];

export const PROMPT_FIT_DESCRIPTIONS: Readonly<Record<PromptFitLabel, string>> =
  {
    ...MODEL_STRENGTH_DESCRIPTIONS,
    [GENERAL_PROMPT_FIT]: 'None of the above stands out',
  };

export const PROMPT_FIT_QUESTION =
  'What does this generation prompt mostly ask for? Pick the one look or subject it depends on most.';

/** Below this the answer is no better than the keyword table. */
export const PROMPT_FIT_MIN_CONFIDENCE = 0.6;

/** Longer prompts add cost, not signal: the ask is in the opening. */
const MAX_PROMPT_CHARS = 600;

/**
 * Quote and run both classify the same prompt. A short shared cache makes
 * them read one answer, whichever pod serves each.
 */
const PROMPT_FIT_CACHE_TTL_SECONDS = 15 * 60;

/** Only visual models have strengths a prompt can be matched against. */
const FIT_CATEGORIES: ReadonlySet<ModelCategory> = new Set([
  ModelCategory.IMAGE,
  ModelCategory.VIDEO,
]);

function isPromptFitLabel(value: string): value is PromptFitLabel {
  return PROMPT_FIT_OPTIONS.some((option) => option === value);
}

/**
 * Reads what a generation prompt is asking for with one cheap typed decision
 * (`TypedDecisionService`), in the router's own vocabulary of model strengths.
 *
 * Resolves `null` whenever there is no usable answer — no provider bound
 * (self-host, or the operator switched it off), a timeout, an error, or a
 * confidence under the floor — and the router then falls back to its keyword
 * table. A classification can never fail a generation.
 *
 * Its vendor spend is attributed to the workspace in the vendor-cost ledger by
 * the decision telemetry, like every other typed decision.
 */
@Traced()
@Injectable()
export class PromptFitService {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly typedDecisionService: TypedDecisionService,
    private readonly logger: LoggerService,
    @Optional() private readonly cacheService?: CacheService,
  ) {}

  async classify(request: PromptFitRequest): Promise<PromptFit | null> {
    const prompt = request.prompt.trim().slice(0, MAX_PROMPT_CHARS);
    if (prompt.length === 0 || !FIT_CATEGORIES.has(request.category)) {
      return null;
    }
    if (!(await this.typedDecisionService.isProviderBound())) {
      return null;
    }

    const answer = await this.readCached(request, prompt);
    return answer ?? null;
  }

  private readCached(
    request: PromptFitRequest,
    prompt: string,
  ): Promise<PromptFit | undefined> {
    const decide = () => this.decide(request, prompt);
    if (!this.cacheService) {
      return decide();
    }
    const key = this.cacheService.generateKey(
      'prompt-fit',
      request.organizationId ?? 'global',
      request.category,
      createHash('sha256').update(prompt).digest('hex').slice(0, 32),
    );
    return this.cacheService.getOrSetWithLock<PromptFit>(key, decide, {
      isBrandNeutral: true,
      ttl: PROMPT_FIT_CACHE_TTL_SECONDS,
    });
  }

  /** `undefined` for no usable answer, so the cache never stores a miss. */
  private async decide(
    request: PromptFitRequest,
    prompt: string,
  ): Promise<PromptFit | undefined> {
    const answer = await this.typedDecisionService.choose<PromptFitLabel>(
      {
        descriptions: PROMPT_FIT_DESCRIPTIONS,
        options: PROMPT_FIT_OPTIONS,
        question: PROMPT_FIT_QUESTION,
        state: { category: request.category, prompt },
      },
      {
        decisionPoint: PROMPT_FIT_DECISION_POINT,
        ...(request.deterministicLabel
          ? { deterministicAnswer: request.deterministicLabel }
          : {}),
        mode: 'live',
        ...(request.organizationId
          ? { organizationId: request.organizationId }
          : {}),
      },
    );

    if (
      !answer ||
      !isPromptFitLabel(answer.value) ||
      answer.confidence < PROMPT_FIT_MIN_CONFIDENCE
    ) {
      if (answer) {
        this.logger.debug(`${this.constructorName} answer below the floor`, {
          confidence: answer.confidence,
          decisionPoint: PROMPT_FIT_DECISION_POINT,
        });
      }
      return undefined;
    }

    return { confidence: answer.confidence, label: answer.value };
  }
}
