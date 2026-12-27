import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { CreateMusicDto } from '@api/collections/musics/dto/create-music.dto';
import {
  buildMusicDirection,
  buildMusicPromptParts,
  type MusicPromptParts,
} from '@api/collections/musics/services/music-generation-direction.util';
import { MediaPromptEnhancementService } from '@api/services/harness/media-prompt-enhancement.service';
import { SkillRuntimeService } from '@api/services/skill-runtime/skill-runtime.service';
import type { GenerationHarnessReceipt } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export interface ComposedMusicPrompt {
  generationHarness?: GenerationHarnessReceipt;
  parts: MusicPromptParts;
}

/** Owns music prompt structuring and enhancement for `MusicGenerationService`. */
@Traced()
@Injectable()
export class MusicPromptService {
  constructor(
    private readonly skillRuntime: SkillRuntimeService,
    private readonly enhancementService: MediaPromptEnhancementService,
  ) {}

  async compose(
    user: User,
    brandId: string,
    createMusicDto: CreateMusicDto,
  ): Promise<ComposedMusicPrompt> {
    if (!brandId) {
      const text = await this.composeWithoutBrand(
        user,
        brandId,
        createMusicDto,
      );
      return { parts: { enhanced: text, own: text } };
    }
    const { enhancer, lockedSlots } = buildMusicDirection(createMusicDto);
    const receipt = await this.enhancementService.enhance({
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
    const generationHarness = withoutGuessedVocals(receipt);
    return {
      generationHarness,
      parts: buildMusicPromptParts(createMusicDto, generationHarness),
    };
  }

  private async composeWithoutBrand(
    user: User,
    brandId: string,
    { requestedSkillSlugs, style, text }: CreateMusicDto,
  ): Promise<string> {
    const trimmedStyle = style?.trim();
    const prompt = trimmedStyle ? `${text} (style: ${trimmedStyle})` : text;
    if (!requestedSkillSlugs?.length) return prompt;
    return this.skillRuntime.applyAuthorizedSkillPrompt({
      actorUserId: user.userId ?? user.id,
      brandId,
      modality: 'audio',
      organizationId: user.organizationId,
      prompt,
      requestedSkillSlugs,
    });
  }
}

/**
 * The enhancer never sees the lyrics field, so its idea of the vocals can
 * contradict it ("Instrumental only" on a song with lyrics). Only the person's
 * own choice of vocals counts.
 */
function withoutGuessedVocals(
  receipt: GenerationHarnessReceipt,
): GenerationHarnessReceipt {
  if (
    receipt.structuredPrompt?.assetType !== 'music' ||
    receipt.slotProvenance?.vocals === 'user'
  )
    return receipt;
  const { vocals: _vocals, ...structuredPrompt } = receipt.structuredPrompt;
  const { vocals: _source, ...slotProvenance } = receipt.slotProvenance ?? {};
  return { ...receipt, slotProvenance, structuredPrompt };
}
