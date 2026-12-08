import { PromptsService } from '@api/collections/prompts/services/prompts.service';
import {
  normalizeRequestedSkillSlugs,
  unavailableRequestedSkill,
} from '@api/collections/skills/utils/requested-skill-slugs.util';
import { TemplatesService } from '@api/collections/templates/services/templates.service';
import { DEFAULT_TEXT_MODEL } from '@api/constants/default-text-model.constant';
import { TEXT_GENERATION_LIMITS } from '@api/constants/text-generation-limits.constant';
import { resolveEnhancePromptSystemPrompt } from '@api/endpoints/ai-actions/prompts/cinematic-enhancement';
import { PromptParser } from '@api/helpers/utils/prompt-parser/prompt-parser.util';
import { AgentChatModelRegistryService } from '@api/services/agent-orchestrator/agent-chat-model-registry.service';
import { OpenRouterService } from '@api/services/integrations/openrouter/services/openrouter.service';
import {
  formatCreativeDirection,
  type MediaCreativeDirection,
  parseMediaPromptOutput,
  resolveMediaPromptOutputContract,
} from '@api/services/prompt-enhancement/media-prompt-output.util';
import {
  parseStructuredMediaPromptResponse,
  resolveStructuredMediaJsonSchema,
  resolveStructuredMediaPromptContract,
  type StructuredMediaLockedSlots,
} from '@api/services/prompt-enhancement/structured-media-prompt-output.util';
import { SkillRuntimeService } from '@api/services/skill-runtime/skill-runtime.service';
import {
  PromptCategory,
  PromptStatus,
  SystemPromptKey,
} from '@genfeedai/contracts';
import type {
  CanonicalStructuredPrompt,
  StructuredPromptSlotProvenance,
} from '@genfeedai/contracts/api-types/contracts/structured-asset-prompt.contract';
import type { SkillSectionReceipt } from '@genfeedai/contracts/interfaces/ai';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Logger, Optional } from '@nestjs/common';

const DEFAULT_TEXT_SYSTEM_PROMPT =
  'You are an expert AI assistant. Follow the instructions carefully and provide high-quality responses.';

export interface PromptEnhancementInput {
  actorUserId?: string;
  organizationId: string;
  brandId?: string | null;
  userPrompt: string;
  promptId?: string;
  systemPromptKey?: string;
  requestedSkillSlugs?: string[];
  model?: string;
  contentType?: 'image' | 'video';
  /** Request strict canonical JSON slots from the enhancer and compile them to model-safe prose. */
  structuredOutput?: boolean;
  /** Explicit user picks locked server-side so enhancement can never override them. */
  lockedSlots?: StructuredMediaLockedSlots;
  /** Video only: whether the target model generates audio. */
  hasAudio?: boolean;
  /** The user's explicit Studio picks, bound into the media prompt. */
  creativeDirection?: MediaCreativeDirection;
  /**
   * Operator rule on what the media may depict (brand offering lock). Sent as
   * guidance, never as part of the user's prompt, so the model does not treat
   * it as a scene to illustrate.
   */
  subjectRule?: string;
  /**
   * The media-relevant part of the brand brief (palette, look, avoid), from
   * `buildMediaEnhancerBrief`. Sent as guidance so the rewrite is written with
   * the brand in view.
   */
  brandBrief?: string;
}

/** Existing AiActions context assembly and BYOK credentials; never accepted from an HTTP DTO. */
export interface PromptEnhancementServerOptions {
  preparedSystemPrompt?: string;
  byokApiKey?: string;
}

export interface PromptEnhancementResult {
  result: string;
  /** Canonical structured slots produced by structured media enhancement. */
  structuredPrompt?: CanonicalStructuredPrompt;
  /** Per-slot source provenance (`user`, `brand`, `enhanced`). */
  slotProvenance?: StructuredPromptSlotProvenance;
  /** Media enhancement only: exclusions the model asked for, kept out of `result`. */
  negativePrompt?: string;
  tokensUsed: number;
  isByok: boolean;
  /** What each skill added to the system prompt: the sections loaded and left out. */
  skillSections?: SkillSectionReceipt[];
}

export class PromptEnhancementResponseError extends Error {
  constructor() {
    super('Prompt enhancement returned an invalid response');
  }
}

@Traced()
@Injectable()
export class PromptEnhancementService {
  private readonly logger = new Logger(PromptEnhancementService.name);

  constructor(
    private readonly openRouter: OpenRouterService,
    private readonly prompts: PromptsService,
    private readonly modelRegistry: AgentChatModelRegistryService,
    @Optional() private readonly templates?: TemplatesService,
    @Optional() private readonly skills?: SkillRuntimeService,
  ) {}

  /**
   * The operator-owned Admin default TEXT model, the same resolver long
   * product text uses; the seed constant applies only when no Admin default
   * resolves. Never a hard-coded provider variant that a deployment's
   * OpenRouter account may not be able to reach (#5265).
   */
  resolveModel(): Promise<string> {
    return this.modelRegistry.resolveModelKey(undefined, DEFAULT_TEXT_MODEL);
  }

  async enhance(
    input: PromptEnhancementInput,
    options?: PromptEnhancementServerOptions,
  ): Promise<PromptEnhancementResult> {
    const requestedSkillSlugs = normalizeRequestedSkillSlugs(
      input.requestedSkillSlugs,
    );
    if (requestedSkillSlugs && !this.skills) throw unavailableRequestedSkill();
    if (input.promptId && input.brandId && !requestedSkillSlugs) {
      const saved = await this.prompts.findOneSelect(
        {
          id: input.promptId,
          organizationId: input.organizationId,
          brandId: input.brandId,
          isDeleted: false,
          isSkipEnhancement: false,
          status: PromptStatus.GENERATED,
          enhanced: input.userPrompt,
        },
        { id: true },
      );
      if (saved)
        return { result: input.userPrompt, tokensUsed: 0, isByok: false };
    }
    const fallback = input.contentType
      ? resolveEnhancePromptSystemPrompt({
          category:
            input.contentType === 'image'
              ? PromptCategory.MODELS_PROMPT_IMAGE
              : PromptCategory.MODELS_PROMPT_VIDEO,
        })
      : DEFAULT_TEXT_SYSTEM_PROMPT;
    const templateKey = input.model
      ? PromptParser.getModelSystemPromptTemplateKey(input.model)
      : (input.systemPromptKey ?? SystemPromptKey.DEFAULT);
    const sectionReceipts: SkillSectionReceipt[] = [];
    const [basePrompt, skillSections, model] = await Promise.all([
      options?.preparedSystemPrompt !== undefined
        ? Promise.resolve(options.preparedSystemPrompt)
        : (
            this.templates
              ?.getRenderedPrompt(templateKey, {}, input.organizationId)
              .catch(() => fallback) ?? Promise.resolve(fallback)
          ).then((rendered) => rendered?.trim() || fallback),
      (
        this.skills?.resolveGenerationSkillPromptSections(
          input.organizationId,
          input.brandId,
          requestedSkillSlugs,
          {
            actorUserId: input.actorUserId,
            modality: input.contentType,
            sectionReceipts,
          },
        ) ?? Promise.resolve('')
      ).then((sections) => sections ?? ''),
      this.resolveModel(),
    ]);
    const guidance = skillSections
      ? `${basePrompt}\n\n${skillSections}`
      : basePrompt;
    const isStructuredMedia = Boolean(
      input.contentType && input.structuredOutput === true,
    );
    const systemContent = this.buildSystemContent(
      guidance,
      input,
      isStructuredMedia,
    );
    if (this.skills?.recordPromptEvidence) {
      void Promise.resolve(
        this.skills.recordPromptEvidence({
          actorUserId: input.actorUserId,
          brandId: input.brandId,
          organizationId: input.organizationId,
          prompt: `${systemContent}\n\n${input.userPrompt}`,
        }),
      ).catch((error: unknown) => {
        this.logger.warn(
          `Failed to record prompt evidence: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    }
    const response = await this.openRouter.chatCompletion(
      {
        max_tokens: TEXT_GENERATION_LIMITS.promptEnhancement,
        messages: [
          {
            content: systemContent,
            role: 'system',
          },
          { content: input.userPrompt, role: 'user' },
        ],
        model,
        // A short rewrite needs no reasoning. A reasoning default model would
        // otherwise spend the whole budget thinking and return empty content.
        reasoning: { enabled: false },
        ...(isStructuredMedia && input.contentType
          ? {
              response_format: {
                json_schema: resolveStructuredMediaJsonSchema(
                  input.contentType,
                ),
                type: 'json_schema' as const,
              },
            }
          : {}),
        temperature: 0.8,
      },
      options?.byokApiKey,
    );
    const result = response.choices[0]?.message?.content?.trim() ?? '';
    if (!result || result.length > 8000)
      throw new PromptEnhancementResponseError();
    const usage = {
      tokensUsed: response.usage?.total_tokens ?? 0,
      isByok: Boolean(options?.byokApiKey),
      ...(sectionReceipts.length > 0 ? { skillSections: sectionReceipts } : {}),
    };
    return this.parseEnhancementOutput(result, input, isStructuredMedia, usage);
  }

  private buildSystemContent(
    guidance: string,
    input: PromptEnhancementInput,
    isStructuredMedia: boolean,
  ): string {
    if (!input.contentType) return guidance;
    return [
      guidance,
      isStructuredMedia
        ? resolveStructuredMediaPromptContract(input.contentType)
        : resolveMediaPromptOutputContract(input.contentType),
      input.subjectRule?.trim()
        ? `Subject rule (applies to what is depicted, never to be quoted):\n${input.subjectRule.trim()}`
        : '',
      input.brandBrief?.trim() ?? '',
      formatCreativeDirection(input.creativeDirection),
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  private parseEnhancementOutput(
    result: string,
    input: PromptEnhancementInput,
    isStructuredMedia: boolean,
    usage: {
      tokensUsed: number;
      isByok: boolean;
      skillSections?: SkillSectionReceipt[];
    },
  ): PromptEnhancementResult {
    if (!input.contentType) return { result, ...usage };
    if (isStructuredMedia) {
      const structured = parseStructuredMediaPromptResponse(
        result,
        input.contentType,
        {
          hasAudio: input.hasAudio,
          lockedSlots: input.lockedSlots,
        },
      );
      if (structured) {
        return {
          result: structured.prompt,
          slotProvenance: structured.slotProvenance,
          structuredPrompt: structured.structuredPrompt,
          ...(structured.negativePrompt
            ? { negativePrompt: structured.negativePrompt }
            : {}),
          ...usage,
        };
      }
    }
    const { prompt, negativePrompt } = parseMediaPromptOutput(result);
    if (!prompt) throw new PromptEnhancementResponseError();
    return {
      result: prompt,
      ...(negativePrompt ? { negativePrompt } : {}),
      ...usage,
    };
  }
}
