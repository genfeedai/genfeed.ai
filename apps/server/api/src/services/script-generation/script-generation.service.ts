import { TEXT_GENERATION_LIMITS } from '@api/constants/text-generation-limits.constant';
import { BRAND_CONTEXT_CHARACTER_BUDGET } from '@api/services/agent-context-assembly/brand-context-budget.util';
import { briefFallbackNotice } from '@api/services/harness/harness-brief.util';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import {
  type ScriptCheckInput,
  ScriptCheckService,
} from '@api/services/output-check/script-check.service';
import type {
  GeneratedScript,
  ScriptGenerationRequest,
} from '@api/services/script-generation/script-generation.interface';
import { TextTaskModelService } from '@api/services/text-task-model/text-task-model.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';

const SCRIPT_BRAND_CONTEXT_UNAVAILABLE =
  'Brand context is unavailable for this script. Please retry.';

const SCRIPT_SYSTEM_PROMPT =
  'You are a senior short-form video scriptwriter. Write the spoken script and the on-screen beats in plain text. Follow the brand brief exactly; never contradict its guardrails, and do not invent claims it does not support.';

/**
 * Scripts are written against the composed harness brief (org directive, brand
 * voice, guardrails, criteria, examples), like the other copy kinds. A script
 * is never written without it: an unresolved brief fails the request instead of
 * letting a generic script through.
 */
@Traced()
@Injectable()
export class ScriptGenerationService {
  constructor(
    private readonly harness: HarnessGenerationService,
    private readonly llm: LlmDispatcherService,
    private readonly logger: LoggerService,
    private readonly textTaskModel: TextTaskModelService,
    private readonly scriptCheck: ScriptCheckService,
  ) {}

  async generate(request: ScriptGenerationRequest): Promise<GeneratedScript> {
    const brief = await this.harness.resolveTextBrief({
      brandId: request.brandId,
      contentType: 'script',
      includeContentMemory: true,
      objective: 'retention',
      organizationId: request.organizationId,
      platform: request.platform,
      topic: request.topic,
      userId: request.userId,
    });
    const formattedBrief = this.harness.formatBrief(brief).trim();
    if (
      !brief ||
      !formattedBrief ||
      formattedBrief.length > BRAND_CONTEXT_CHARACTER_BUDGET
    ) {
      this.logger.warn(`${this.constructor.name} harness brief unavailable`, {
        brandId: request.brandId,
        organizationId: request.organizationId,
      });
      throw new ServiceUnavailableException(SCRIPT_BRAND_CONTEXT_UNAVAILABLE);
    }

    const model = await this.textTaskModel.resolve('copywriting', {
      brandId: request.brandId,
      explicit: request.model,
      organizationId: request.organizationId,
      platform: request.platform,
    });
    const messages: ScriptCheckInput['messages'] = [
      {
        content: `${SCRIPT_SYSTEM_PROMPT}\n\n${formattedBrief}`,
        role: 'system',
      },
      { content: buildScriptRequestPrompt(request), role: 'user' },
    ];
    const completion = await this.llm.chatCompletion(
      {
        max_tokens: TEXT_GENERATION_LIMITS.scriptDraft,
        messages: [...messages],
        model,
        temperature: 0.6,
      },
      request.organizationId,
    );
    const notice = briefFallbackNotice(brief);
    const choice = completion.choices[0];
    const content = choice?.message?.content?.trim() ?? '';
    const checkInput: ScriptCheckInput = {
      brandId: request.brandId,
      brief: { guardrails: brief.guardrails ?? [], text: formattedBrief },
      draft: { content, isCutOff: choice?.finish_reason === 'length' },
      messages,
      organizationId: request.organizationId,
      request,
      userId: request.userId,
    };
    if (this.scriptCheck.mode === 'observe') {
      // Nothing depends on the outcome yet, so nobody waits for it.
      void this.scriptCheck.observe(checkInput);
      return { content, model, ...(notice ? { notice } : {}) };
    }
    const checked = await this.scriptCheck.checkAndRepair(checkInput);
    return {
      check: checked.check,
      content: checked.content,
      model: checked.rewriteModel ?? model,
      ...(notice ? { notice } : {}),
    };
  }
}

function buildScriptRequestPrompt(request: ScriptGenerationRequest): string {
  return [
    `Write a script about: ${request.topic}`,
    request.platform ? `Platform: ${request.platform}` : undefined,
    request.durationSeconds
      ? `Target length: about ${request.durationSeconds} seconds when spoken.`
      : undefined,
    request.instructions
      ? `Additional instructions: ${request.instructions}`
      : undefined,
  ]
    .filter(Boolean)
    .join('\n');
}
