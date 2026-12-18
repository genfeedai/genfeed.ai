import {
  AiActionType,
  ExecuteAiActionDto,
} from '@api/endpoints/ai-actions/dto/ai-action.dto';
import {
  AI_ACTION_PROMPTS,
  resolveAddHashtagsSystemPrompt,
} from '@api/endpoints/ai-actions/prompts/action-prompts';
import { resolveEnhancePromptSystemPrompt } from '@api/endpoints/ai-actions/prompts/cinematic-enhancement';
import { AgentContextAssemblyService } from '@api/services/agent-context-assembly/agent-context-assembly.service';
import { ByokService } from '@api/services/byok/byok.service';
import { briefFallbackNotice } from '@api/services/harness/harness-brief.util';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import {
  TextGenerationReceipt,
  TextGenerationReceiptService,
} from '@api/services/harness/text-generation-receipt.service';
import { getDefaultModel } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { OpenRouterService } from '@api/services/integrations/openrouter/services/openrouter.service';
import { PromptEnhancementService } from '@api/services/prompt-enhancement/prompt-enhancement.service';
import { ByokProvider } from '@genfeedai/contracts';
import { GENFEED_YOUTUBE_LINK_RULE } from '@genfeedai/contracts/constants';
import { cleanYouTubeLinksInText } from '@helpers/utm/youtube-url.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

export interface AiActionResult {
  result: string;
  tokensUsed: number;
  isByok: boolean;
  /** Set when the brand's rules could not be read and the default packs wrote it. */
  notice?: string;
  /** How the copy was written; present for the actions that write copy for a brand. */
  receipt?: TextGenerationReceipt;
}

/** The actions whose output a person may publish; the rest analyse or prepare a prompt. */
const COPY_ACTIONS: ReadonlySet<AiActionType> = new Set([
  AiActionType.REWRITE,
  AiActionType.SHORTEN,
  AiActionType.EXPAND,
  AiActionType.TONE_ADJUST,
  AiActionType.SEO_OPTIMIZE,
  AiActionType.ADD_HASHTAGS,
  AiActionType.HOOK_GENERATOR,
  AiActionType.ADAPT_PLATFORM,
  AiActionType.CONTENT_SUGGEST,
]);

const BRAND_RULES_UNAVAILABLE =
  'Brand context is unavailable. Try again in a moment.';

@Traced()
@Injectable()
export class AiActionsService {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly contextAssemblyService: AgentContextAssemblyService,
    private readonly openRouterService: OpenRouterService,
    private readonly byokService: ByokService,
    private readonly loggerService: LoggerService,
    private readonly promptEnhancementService: PromptEnhancementService,
    private readonly harness: HarnessGenerationService,
    private readonly receipts: TextGenerationReceiptService,
  ) {}

  private async getByokApiKey(orgId: string): Promise<string | undefined> {
    const resolved = await this.byokService.resolveApiKey(
      orgId,
      ByokProvider.OPENROUTER,
    );
    return resolved?.apiKey;
  }

  async execute(
    orgId: string,
    dto: ExecuteAiActionDto,
    actor?: { brandId?: string | null; userId?: string },
  ): Promise<AiActionResult> {
    const promptConfig = AI_ACTION_PROMPTS[dto.action];

    if (!promptConfig) {
      throw new BadRequestException(`Unknown action type: ${dto.action}`);
    }

    let systemPrompt: string;
    if (dto.action === AiActionType.ENHANCE_PROMPT) {
      systemPrompt = resolveEnhancePromptSystemPrompt({
        category: dto.context?.category,
      });
    } else if (dto.action === AiActionType.ADD_HASHTAGS) {
      systemPrompt = resolveAddHashtagsSystemPrompt(dto.context?.platform);
    } else {
      systemPrompt = promptConfig.systemPrompt;
    }

    if (dto.context) {
      for (const [key, value] of Object.entries(dto.context)) {
        systemPrompt = systemPrompt.replace(`{{${key}}}`, value);
      }
    }

    // Single-turn helper: retrieve brand knowledge and semantically close
    // recent posts when they exist. Empty stores stay a no-op (#2460).
    const brandContext = await this.contextAssemblyService.assembleContext({
      brandId: actor?.brandId ?? undefined,
      layers: {
        brandGuidance: true,
        brandIdentity: true,
        brandMemory: true,
        performancePatterns: true,
        ragContext: true,
        recentPosts: true,
      },
      organizationId: orgId,
      query: dto.content,
      userId: actor?.userId,
    });
    if (brandContext) {
      const brandPreamble = this.contextAssemblyService.buildSystemPrompt(
        '',
        brandContext,
      );
      systemPrompt = `${brandPreamble}\n\n${systemPrompt}`;
    }

    const copyBrandId = COPY_ACTIONS.has(dto.action) ? actor?.brandId : null;
    let notice: string | undefined;
    if (copyBrandId && actor?.userId) {
      const brief = await this.harness.resolveTextBrief({
        brandId: copyBrandId,
        contentType: 'post',
        objective: 'engagement',
        organizationId: orgId,
        platform: dto.context?.platform,
        userId: actor.userId,
      });
      const rules = this.harness.formatBrief(brief).trim();
      if (!rules)
        throw new ServiceUnavailableException(BRAND_RULES_UNAVAILABLE);
      systemPrompt = `${rules}\n\n${systemPrompt}\n\n${GENFEED_YOUTUBE_LINK_RULE}`;
      notice = briefFallbackNotice(brief);
    }

    const model = getDefaultModel(promptConfig.modelTier);
    const byokApiKey = await this.getByokApiKey(orgId);

    try {
      if (dto.action === AiActionType.ENHANCE_PROMPT) {
        return await this.promptEnhancementService.enhance(
          {
            actorUserId: actor?.userId,
            brandId: actor?.brandId,
            organizationId: orgId,
            userPrompt: dto.content,
          },
          { preparedSystemPrompt: systemPrompt, byokApiKey },
        );
      }
      const response = await this.openRouterService.chatCompletion(
        {
          max_tokens: 2000,
          messages: [
            { content: systemPrompt, role: 'system' },
            { content: dto.content, role: 'user' },
          ],
          model,
          temperature: 0.7,
        },
        byokApiKey,
      );

      const resultText = response.choices[0]?.message?.content ?? '';
      const tokensUsed = response.usage?.total_tokens ?? 0;

      const receipt =
        copyBrandId && actor?.userId
          ? await this.receipts.build({
              brandId: copyBrandId,
              contentType: 'post',
              model,
              organizationId: orgId,
              platform: dto.context?.platform,
              userId: actor.userId,
            })
          : undefined;

      return {
        isByok: !!byokApiKey,
        ...(notice ? { notice } : {}),
        ...(receipt ? { receipt } : {}),
        result: cleanYouTubeLinksInText(resultText.trim()),
        tokensUsed,
      };
    } catch (error: unknown) {
      const errorRecord = error as {
        message?: string;
        response?: {
          status?: number;
          statusText?: string;
        };
      };

      this.loggerService.error(
        `${this.constructorName}.execute failed for org=${orgId} action=${dto.action}`,
        {
          message: errorRecord?.message ?? 'Unknown error',
          status: errorRecord?.response?.status,
          statusText: errorRecord?.response?.statusText,
        },
      );
      throw error;
    }
  }
}
