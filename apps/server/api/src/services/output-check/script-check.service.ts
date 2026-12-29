import { TEXT_GENERATION_LIMITS } from '@api/constants/text-generation-limits.constant';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import type { OpenRouterMessage } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import {
  expectedLlmCostMicros,
  maximumLlmCostMicros,
  spentLlmCostMicros,
} from '@api/services/output-check/output-check-llm-cost.util';
import {
  isCostAccepted,
  notStarted,
} from '@api/services/output-check/output-check-paid-part.util';
import {
  buildScriptCheckMessages,
  findScriptAnswerFailures,
  findScriptRuleFailures,
  type ScriptAnswers,
  type ScriptCheckRequest,
  scriptAnswersSchema,
} from '@api/services/output-check/script-check.util';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import type {
  OutputCheckPaidPart,
  ScriptCheckReport,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';

const CHECK_SCHEMA_NAME = 'script_check';
/**
 * An unusable answer is asked for once more by the structured call itself, and
 * that second question also carries the first answer.
 */
const MAXIMUM_COST_CALLS = 3;
const CALL_TIMEOUT_MS = 60_000;
const PAID_PART = 'An AI model compares the script with the brief.';

export interface ScriptCheckInput extends ScriptCheckRequest {
  acceptedCostUsd?: number;
  brandId: string;
  organizationId: string;
  platform?: string;
  script: string;
  /** The person who started the check. */
  userId: string;
}

/**
 * Checks one script because a person asked for it; nothing else may call this.
 * Length and banned wording are free. The questions a model answers cost money:
 * they are asked only when the caller accepted their maximum cost, on Genfeed's
 * own key, and never with customer credits. The script itself is not changed.
 */
@Traced()
@Injectable()
export class ScriptCheckService {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly harness: HarnessGenerationService,
    private readonly llm: LlmDispatcherService,
    private readonly logger: LoggerService,
  ) {}

  async check(input: ScriptCheckInput): Promise<ScriptCheckReport> {
    const brief = await this.harness.resolveTextBrief({
      brandId: input.brandId,
      contentType: 'script',
      // Searching the brand's knowledge calls a paid model.
      includeContentMemory: false,
      objective: 'retention',
      organizationId: input.organizationId,
      platform: input.platform,
      topic: input.topic,
      userId: input.userId,
    });
    if (!brief || brief.receipts?.fallback)
      throw new ServiceUnavailableException(
        'The rules of this brand could not be read, so the script was not checked. Nothing was spent.',
      );

    const failures = findScriptRuleFailures(
      input.script,
      input,
      brief.guardrails ?? [],
    );
    const { answers, paid } = await this.ask(
      input,
      buildScriptCheckMessages(
        input.script,
        input,
        this.harness.formatBrief(brief),
      ),
    );
    if (answers)
      failures.push(...findScriptAnswerFailures(input.script, answers));
    return {
      failures,
      kind: 'script',
      paid,
      state:
        failures.length > 0 ? 'failed' : answers ? 'passed' : 'unavailable',
    };
  }

  private async ask(
    input: ScriptCheckInput,
    messages: OpenRouterMessage[],
  ): Promise<{ answers: ScriptAnswers | null; paid: OutputCheckPaidPart }> {
    const model = LLM_DEFAULTS.volumeAgent;
    const maxTokens = TEXT_GENERATION_LIMITS.scriptCheck;
    const once = maximumLlmCostMicros(model, messages, maxTokens);
    const expected = expectedLlmCostMicros(model, messages);
    if (once === null || expected === null)
      throw new ServiceUnavailableException(
        'The price of the checking model is unknown, so nothing was started.',
      );
    const quote = notStarted(PAID_PART, expected, once * MAXIMUM_COST_CALLS);
    if (!isCostAccepted(quote, input.acceptedCostUsd))
      return { answers: null, paid: quote };

    let spentMicros = 0;
    const spentUsd = () => (spentMicros > 0 ? spentMicros / 1_000_000 : null);
    try {
      const answers = await this.llm.completeStructured(
        {
          max_tokens: maxTokens,
          messages,
          model,
          onAttempt: ({ usage }) => {
            spentMicros += spentLlmCostMicros(model, usage);
          },
          schema: scriptAnswersSchema,
          schemaName: CHECK_SCHEMA_NAME,
          signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
          temperature: 0,
        },
        input.organizationId,
        { brandId: input.brandId, isPlatformPaid: true, userId: input.userId },
      );
      return {
        answers,
        paid: { ...quote, spentUsd: spentUsd(), state: 'done' },
      };
    } catch (error: unknown) {
      this.logger.warn(
        `${this.constructorName} could not finish a script check: ${getErrorMessage(error)}`,
        { organizationId: input.organizationId },
      );
      return {
        answers: null,
        paid: { ...quote, spentUsd: spentUsd(), state: 'unavailable' },
      };
    }
  }
}
