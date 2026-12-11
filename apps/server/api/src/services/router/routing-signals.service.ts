import type {
  ModelSelectionOptions,
  PromptAnalysis,
} from '@api/services/router/interfaces/router.interfaces';
import { ModelOutcomeFeedbackService } from '@api/services/router/model-outcome-feedback.service';
import { analyzePrompt } from '@api/services/router/prompt-analysis.util';
import {
  GENERAL_PROMPT_FIT,
  PromptFitService,
} from '@api/services/router/prompt-fit.service';
import { ModelCategory } from '@genfeedai/contracts';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Per-model score nudge from past outcomes, keyed by model key. */
export type OutcomeAdjustments = ReadonlyMap<string, number>;

export const NO_OUTCOMES: OutcomeAdjustments = new Map();

export interface RoutingSignals {
  analysis: PromptAnalysis;
  outcomes: OutcomeAdjustments;
}

/**
 * What the router reads besides the registry before it scores: what the prompt
 * asks for, and how each model has been doing.
 *
 * The prompt starts as the keyword read. When the prompt-fit classifier has a
 * confident answer it replaces what the keywords guessed the prompt asks for;
 * no provider bound, a timeout or a low confidence leaves the keyword read as
 * it was. Quote and run both read here, so they see the same signals.
 */
@Traced()
@Injectable()
export class RoutingSignalsService {
  constructor(
    private readonly promptFitService: PromptFitService,
    private readonly outcomeFeedbackService: ModelOutcomeFeedbackService,
  ) {}

  async read(options: ModelSelectionOptions): Promise<RoutingSignals> {
    const analysis = analyzePrompt(options.prompt);
    if (!this.isPromptScored(options)) {
      return { analysis, outcomes: NO_OUTCOMES };
    }

    const [fit, outcomes] = await Promise.all([
      this.promptFitService.classify({
        category: options.category,
        deterministicLabel: analysis.detectedFeatures[0] ?? GENERAL_PROMPT_FIT,
        organizationId: options.organizationId,
        prompt: options.prompt,
      }),
      this.outcomeFeedbackService.getAdjustments(options.category),
    ]);

    return {
      analysis: fit
        ? {
            ...analysis,
            detectedFeatures:
              fit.label === GENERAL_PROMPT_FIT ? [] : [fit.label],
            fit,
          }
        : analysis,
      outcomes,
    };
  }

  /**
   * Image Fastest and Lowest Cost are decided on tiers and price alone, so
   * neither the prompt nor past outcomes can change the pick: skip both reads.
   */
  private isPromptScored(options: ModelSelectionOptions): boolean {
    return !(
      options.category === ModelCategory.IMAGE &&
      (options.prioritize === 'speed' || options.prioritize === 'cost')
    );
  }
}
