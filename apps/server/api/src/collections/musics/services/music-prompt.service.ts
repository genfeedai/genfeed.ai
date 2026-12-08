import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { CreateMusicDto } from '@api/collections/musics/dto/create-music.dto';
import {
  buildMusicDirection,
  resolveRawMusicDispatchPrompt,
} from '@api/collections/musics/services/music-generation-direction.util';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import { MediaPromptEnhancementService } from '@api/services/harness/media-prompt-enhancement.service';
import { SkillRuntimeService } from '@api/services/skill-runtime/skill-runtime.service';
import type { GenerationHarnessReceipt } from '@genfeedai/contracts/interfaces';
import { buildMediaPromptFromHarness } from '@genfeedai/harness';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable, Optional } from '@nestjs/common';

export interface ComposedMusicPrompt {
  effectiveText: string;
  generationHarness?: GenerationHarnessReceipt;
}

/**
 * Owns music prompt structuring, enhancement, brand harness folding, and
 * skill application for `MusicGenerationService`.
 */
@Traced()
@Injectable()
export class MusicPromptService {
  constructor(
    private readonly harnessGenerationService: HarnessGenerationService,
    @Optional() private readonly skillRuntime?: SkillRuntimeService,
    @Optional()
    private readonly enhancementService?: MediaPromptEnhancementService,
  ) {}

  async compose(
    user: User,
    brandId: string,
    createMusicDto: CreateMusicDto,
  ): Promise<ComposedMusicPrompt> {
    if (this.enhancementService && brandId) {
      const { enhancer, lockedSlots } = buildMusicDirection(createMusicDto);
      const generationHarness = await this.enhancementService.enhance({
        actorUserId: user.userId ?? user.id,
        apiKeyId: user.apiKeyId,
        brandId,
        ...(createMusicDto.brandMode
          ? { brandMode: createMusicDto.brandMode }
          : {}),
        contentType: 'music',
        ...(enhancer.lines.length > 0 || enhancer.durationSeconds
          ? { creativeDirection: enhancer }
          : {}),
        harness: createMusicDto.harness,
        isApiKey: user.isApiKey,
        ...(Object.keys(lockedSlots).length > 0 ? { lockedSlots } : {}),
        model: createMusicDto.model,
        organizationId: user.organizationId,
        prompt: createMusicDto.text,
        ...(createMusicDto.requestedSkillSlugs?.length
          ? { requestedSkillSlugs: createMusicDto.requestedSkillSlugs }
          : {}),
        scopes: user.scopes,
      });
      const effectiveText =
        generationHarness.status === 'skipped'
          ? resolveRawMusicDispatchPrompt(createMusicDto, generationHarness)
          : generationHarness.enhancedPrompt;
      generationHarness.enhancedPrompt = effectiveText;
      return { effectiveText, generationHarness };
    }

    const styled = this.applyStyle(createMusicDto.text, createMusicDto.style);
    const brief = brandId
      ? await this.harnessGenerationService.resolveBrief({
          apiKeyId: user.apiKeyId,
          brandId,
          contentType: 'music',
          includeContentMemory: true,
          isApiKey: user.isApiKey,
          organizationId: user.organizationId,
          scopes: user.scopes,
          surface: 'media',
          topic: styled,
          userId: user.userId ?? user.id,
        })
      : null;
    const prompt = brief ? buildMediaPromptFromHarness(styled, brief) : styled;
    if (!createMusicDto.requestedSkillSlugs?.length) {
      return { effectiveText: prompt };
    }
    if (!this.skillRuntime) {
      throw new BadRequestException(
        'Selected skills are unavailable for this music generation',
      );
    }
    return {
      effectiveText: await this.skillRuntime.applyAuthorizedSkillPrompt({
        actorUserId: user.userId ?? user.id,
        brandId,
        modality: 'audio',
        organizationId: user.organizationId,
        prompt,
        requestedSkillSlugs: createMusicDto.requestedSkillSlugs,
      }),
    };
  }

  private applyStyle(text: string, style: string | undefined): string {
    const trimmedStyle = style?.trim();
    return trimmedStyle ? `${text} (style: ${trimmedStyle})` : text;
  }
}
