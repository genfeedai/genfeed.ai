import { TEXT_GENERATION_LIMITS } from '@api/constants/text-generation-limits.constant';
import { ServerFunnelCaptureService } from '@api/services/analytics/server-funnel-capture.service';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import type { OpenRouterMessage } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { SCRIPT_CHECK_MODE } from '@api/services/output-check/output-check.constants';
import {
  OutputCheckBudgetService,
  type OutputCheckReservation,
} from '@api/services/output-check/output-check-budget.service';
import {
  maximumLlmCostMicros,
  spentLlmCostMicros,
} from '@api/services/output-check/output-check-llm-cost.util';
import {
  buildScriptCheckMessages,
  buildScriptRewriteMessages,
  findScriptAnswerFailures,
  findScriptRuleFailures,
  type ScriptAnswers,
  type ScriptCheckRequest,
  type ScriptDraft,
  scriptAnswersSchema,
} from '@api/services/output-check/script-check.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  LLM_DEFAULTS,
  OUTPUT_CHECKED_EVENT,
} from '@genfeedai/contracts/constants';
import type {
  OutputCheckMode,
  OutputCheckState,
  ScriptCheck,
  ScriptCheckFailure,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { Injectable } from '@nestjs/common';

const CHECK_SCHEMA_NAME = 'script_check';
/** An unusable answer is asked for once more by the structured call itself. */
const CHECK_ATTEMPTS = 2;
const CALL_TIMEOUT_MS = 60_000;

export interface ScriptCheckInput {
  brandId: string;
  /** The brief the script was written against. */
  brief: { guardrails: readonly string[]; text: string };
  draft: ScriptDraft;
  /** The messages the script was written from, for the rewrite. */
  messages: readonly OpenRouterMessage[];
  organizationId: string;
  request: ScriptCheckRequest;
  userId: string;
}

export interface CheckedScript {
  check: ScriptCheck;
  content: string;
  /** The model that wrote the returned script, when the rewrite replaced it. */
  rewriteModel?: string;
}

interface ScriptReview {
  failures: ScriptCheckFailure[];
  /** False when the model's half could not run. */
  isComplete: boolean;
}

/** What Genfeed spent on one script. */
interface Spend {
  micros: number;
}

/**
 * Checks a script before anything is made from it. Genfeed pays: the calls run
 * on the platform's key inside a daily cap and never touch customer credits.
 *
 * In `repair` mode a failed script is rewritten once and checked once more. The
 * rewrite is used only when it passes; in every other case the customer keeps
 * the script as first written, with what is wrong with it. A check that could
 * not finish never causes a rewrite.
 */
@Traced()
@Injectable()
export class ScriptCheckService {
  readonly mode: OutputCheckMode = SCRIPT_CHECK_MODE;
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmDispatcherService,
    private readonly budget: OutputCheckBudgetService,
    private readonly analytics: ServerFunnelCaptureService,
    private readonly logger: LoggerService,
  ) {}

  /** Checks and records without repairing; never throws and changes nothing. */
  async observe(input: ScriptCheckInput): Promise<void> {
    await this.run(input, 'observe');
  }

  async checkAndRepair(input: ScriptCheckInput): Promise<CheckedScript> {
    return this.run(input, 'repair');
  }

  private async run(
    input: ScriptCheckInput,
    mode: OutputCheckMode,
  ): Promise<CheckedScript> {
    const spend: Spend = { micros: 0 };
    const original = (
      state: OutputCheckState,
      failures: ScriptCheckFailure[] = [],
    ): CheckedScript => ({
      check: { failures, state },
      content: input.draft.content,
    });
    let found: ScriptCheckFailure[] = [];
    let result: CheckedScript;
    try {
      if (!(await this.isEnabled(input.organizationId))) {
        result = original('skipped');
      } else {
        const review = await this.review(input, input.draft, spend);
        found = review.failures;
        if (found.length === 0)
          result = original(review.isComplete ? 'passed' : 'unavailable');
        else
          result =
            (mode === 'repair'
              ? await this.repair(input, found, spend)
              : null) ?? original('failed', found);
      }
    } catch (error: unknown) {
      this.logger.warn(
        `${this.constructorName} could not check a script: ${getErrorMessage(error)}`,
        { organizationId: input.organizationId },
      );
      result =
        found.length > 0 ? original('failed', found) : original('unavailable');
    }
    this.record(input, mode, result.check.state, found, spend);
    return result;
  }

  private async isEnabled(organizationId: string): Promise<boolean> {
    const settings = await this.prisma.organizationSetting.findFirst({
      select: { isVerifyScriptEnabled: true },
      where: { organizationId },
    });
    return settings?.isVerifyScriptEnabled ?? true;
  }

  private async review(
    input: ScriptCheckInput,
    draft: ScriptDraft,
    spend: Spend,
  ): Promise<ScriptReview> {
    const failures = findScriptRuleFailures(
      draft,
      input.request,
      input.brief.guardrails,
    );
    if (!draft.content.trim()) return { failures, isComplete: true };
    const answers = await this.ask(input, draft.content, spend);
    return {
      failures: answers
        ? [...failures, ...findScriptAnswerFailures(draft.content, answers)]
        : failures,
      isComplete: answers !== null,
    };
  }

  /** The yes/no questions; null when they could not be asked or answered. */
  private async ask(
    input: ScriptCheckInput,
    content: string,
    spend: Spend,
  ): Promise<ScriptAnswers | null> {
    const model = LLM_DEFAULTS.volumeAgent;
    const maxTokens = TEXT_GENERATION_LIMITS.scriptCheck;
    const messages = buildScriptCheckMessages(
      content,
      input.request,
      input.brief.text,
    );
    // The second attempt also carries the first answer.
    const once = maximumLlmCostMicros(model, messages, maxTokens);
    const reservation =
      once === null
        ? null
        : await this.budget.reserve(
            input.organizationId,
            once * (CHECK_ATTEMPTS + 1),
          );
    if (!reservation) return null;
    return this.pay(reservation, spend, 'check', (onSpent) =>
      this.llm.completeStructured(
        {
          max_tokens: maxTokens,
          messages,
          model,
          onAttempt: ({ usage }) => onSpent(spentLlmCostMicros(model, usage)),
          schema: scriptAnswersSchema,
          schemaName: CHECK_SCHEMA_NAME,
          signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
          temperature: 0,
        },
        input.organizationId,
        this.callContext(input),
      ),
    );
  }

  /** One rewrite, used only when it passes the whole check; otherwise null. */
  private async repair(
    input: ScriptCheckInput,
    failures: readonly ScriptCheckFailure[],
    spend: Spend,
  ): Promise<CheckedScript | null> {
    const model = LLM_DEFAULTS.contentWriting;
    const maxTokens = TEXT_GENERATION_LIMITS.scriptDraft;
    const messages = buildScriptRewriteMessages(
      input.messages,
      input.draft.content,
      failures,
    );
    const maximum = maximumLlmCostMicros(model, messages, maxTokens);
    const reservation =
      maximum === null
        ? null
        : await this.budget.reserve(input.organizationId, maximum);
    if (!reservation) return null;
    const completion = await this.pay(
      reservation,
      spend,
      'rewrite',
      async (onSpent) => {
        const response = await this.llm.chatCompletion(
          {
            max_tokens: maxTokens,
            messages,
            model,
            signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
            temperature: 0.4,
          },
          input.organizationId,
          this.callContext(input),
        );
        onSpent(spentLlmCostMicros(model, response.usage));
        return response;
      },
    );
    const choice = completion?.choices[0];
    const draft: ScriptDraft = {
      content: choice?.message?.content?.trim() ?? '',
      isCutOff: choice?.finish_reason === 'length',
    };
    const review = await this.review(input, draft, spend);
    return review.isComplete && review.failures.length === 0
      ? {
          check: { failures: [], state: 'repaired' },
          content: draft.content,
          rewriteModel: model,
        }
      : null;
  }

  /**
   * Runs one paid call inside its reservation. A call that reported no cost, a
   * failed one included, may still have been billed, so it keeps the maximum.
   */
  private async pay<T>(
    reservation: OutputCheckReservation,
    spend: Spend,
    step: 'check' | 'rewrite',
    call: (onSpent: (micros: number) => void) => Promise<T>,
  ): Promise<T | null> {
    let spent = 0;
    let result: T | null = null;
    try {
      result = await call((micros) => {
        spent += micros;
      });
    } catch (error: unknown) {
      this.logger.warn(
        `${this.constructorName} ${step} call failed: ${getErrorMessage(error)}`,
      );
    }
    const settled = spent > 0 ? spent : reservation.micros;
    spend.micros += settled;
    await this.budget.settle(reservation, settled);
    return result;
  }

  private callContext({ brandId, userId }: ScriptCheckInput) {
    return { brandId, isPlatformPaid: true, userId };
  }

  private record(
    input: ScriptCheckInput,
    mode: OutputCheckMode,
    state: OutputCheckState,
    found: readonly ScriptCheckFailure[],
    spend: Spend,
  ): void {
    void this.analytics
      .capture({
        distinctId: input.userId,
        event: OUTPUT_CHECKED_EVENT,
        organizationId: input.organizationId,
        properties: {
          cost_micros: spend.micros,
          failure_codes: [...new Set(found.map(({ code }) => code))],
          kind: 'script',
          mode,
          organization_id: input.organizationId,
          state,
        },
      })
      .catch(() => undefined);
  }
}
