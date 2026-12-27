import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { normalizeRequestedSkillSlugs } from '@api/collections/skills/utils/requested-skill-slugs.util';
import { AgentAvatarTwinToolHandler } from '@api/services/agent-orchestrator/tools/agent-avatar-twin-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentVoiceToolHandler } from '@api/services/agent-orchestrator/tools/agent-voice-tool-handler.service';
import { GenerationHarnessSettingsService } from '@api/services/harness/generation-harness-settings.service';
import { MediaPromptEnhancementService } from '@api/services/harness/media-prompt-enhancement.service';
import { ActivitySource } from '@genfeedai/contracts';
import { ENHANCE_PROMPT_CREDIT_COST } from '@genfeedai/contracts/constants';
import type {
  AgentToolResult,
  UpdateGenerationHarnessSettings,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable, Optional } from '@nestjs/common';

@Traced()
@Injectable()
export class AgentGenerationSettingsToolHandler {
  constructor(
    private readonly settings: GenerationHarnessSettingsService,
    private readonly enhancement: MediaPromptEnhancementService,
    private readonly voices: AgentVoiceToolHandler,
    private readonly avatarTwins: AgentAvatarTwinToolHandler,
    @Optional() private readonly creditsUtilsService?: CreditsUtilsService,
  ) {}

  handles(toolName: string): boolean {
    return (
      toolName === 'set_generation_settings' || toolName === 'enhance_prompt'
    );
  }

  async execute(
    toolName: string,
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    switch (toolName) {
      case 'enhance_prompt':
        return this.enhance(params, ctx);
      case 'set_generation_settings':
        return this.set(params, ctx);
      default:
        throw new BadRequestException(
          `Unknown generation settings tool: ${toolName}`,
        );
    }
  }

  async enhance(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const brandId = this.brandId(params, ctx);
    if (!brandId || typeof params.prompt !== 'string' || !params.prompt.trim())
      throw new BadRequestException(
        'brandId and a nonempty prompt are required',
      );
    if (params.contentType !== 'image' && params.contentType !== 'video')
      throw new BadRequestException('contentType must be image or video');
    if (params.harness !== undefined && typeof params.harness !== 'boolean')
      throw new BadRequestException('harness must be a boolean');
    const requestedSkillSlugs = normalizeRequestedSkillSlugs(
      params.requestedSkillSlugs,
    );
    const receipt = await this.enhancement.enhance({
      ...(requestedSkillSlugs ? { requestedSkillSlugs } : {}),
      actorUserId: ctx.userId,
      organizationId: ctx.organizationId,
      brandId,
      prompt: params.prompt,
      contentType: params.contentType,
      model: typeof params.model === 'string' ? params.model : undefined,
      harness: params.harness,
    });
    if (receipt.status !== 'applied') {
      return {
        success: true,
        creditsUsed: 0,
        isBillingDelegated: true,
        data: { generationHarness: receipt, prompt: receipt.enhancedPrompt },
      };
    }
    if (this.creditsUtilsService) {
      await this.creditsUtilsService.deductCreditsFromOrganization(
        ctx.organizationId,
        ctx.userId,
        ENHANCE_PROMPT_CREDIT_COST,
        'Enhance prompt',
        ActivitySource.SCRIPT,
        { brandId },
      );
    }
    return {
      success: true,
      creditsUsed: ENHANCE_PROMPT_CREDIT_COST,
      isBillingDelegated: Boolean(this.creditsUtilsService),
      data: { generationHarness: receipt, prompt: receipt.enhancedPrompt },
    };
  }

  async get(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const brandId = this.brandId(params, ctx);
    return {
      success: true,
      creditsUsed: 0,
      data: { ...(await this.settings.get(ctx.organizationId, brandId)) },
    };
  }

  async set(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (params.defaultAvatar !== undefined) {
      if (params.isEnabled !== undefined || params.defaultVoice !== undefined) {
        throw new BadRequestException(
          'Set defaultAvatar on its own; use isTwinVoiceUsed for its voice.',
        );
      }
      return this.avatarTwins.setBrandDefault(params, ctx);
    }
    if (params.defaultVoice !== undefined) {
      if (params.isEnabled !== undefined) {
        throw new BadRequestException(
          'Set defaultVoice or isEnabled in one call, not both.',
        );
      }
      return this.voices.setBrandDefault(params, ctx);
    }
    if (
      (params.scope !== 'organization' && params.scope !== 'brand') ||
      (params.isEnabled !== null && typeof params.isEnabled !== 'boolean')
    ) {
      throw new BadRequestException(
        'scope and a boolean or null isEnabled are required',
      );
    }
    const input: UpdateGenerationHarnessSettings = {
      scope: params.scope,
      isEnabled: params.isEnabled,
      brandId: this.brandId(params, ctx),
    };
    return {
      success: true,
      creditsUsed: 0,
      data: {
        ...(await this.settings.set(ctx.organizationId, ctx.userId, input)),
      },
    };
  }

  private brandId(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): string | undefined {
    if (
      params.brandId !== undefined &&
      (typeof params.brandId !== 'string' || !params.brandId.trim())
    )
      throw new BadRequestException('brandId must be a nonempty string');
    return typeof params.brandId === 'string' ? params.brandId : ctx.brandId;
  }
}
