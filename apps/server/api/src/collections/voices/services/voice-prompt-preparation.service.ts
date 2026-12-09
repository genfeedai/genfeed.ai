import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { PromptsService } from '@api/collections/prompts/services/prompts.service';
import type { GenerateVoiceDto } from '@api/collections/voices/dto/generate-voice.dto';
import {
  type PreparedVoicePrompt,
  prepareVoiceStructuredPrompt,
} from '@api/collections/voices/services/voice-prompt-preparation.util';
import { MediaPromptEnhancementService } from '@api/services/harness/media-prompt-enhancement.service';
import { SkillRuntimeService } from '@api/services/skill-runtime/skill-runtime.service';
import type { PinnedRuntimeSkill } from '@genfeedai/contracts/interfaces/ai';
import { Traced } from '@libs/tracing/traced';
import {
  HttpException,
  HttpStatus,
  Injectable,
  Optional,
} from '@nestjs/common';

export interface VoiceSkillContext {
  brandId?: string;
  organizationId: string;
  pinnedSkills?: PinnedRuntimeSkill[];
  requestedSkillSlugs?: string[];
  text: string;
  userId: string;
}

/**
 * Owns structured voice prompt preparation (verbatim-by-default), Prompt
 * persistence, and authorized audio skill application for
 * `VoiceGenerationService`.
 */
@Traced()
@Injectable()
export class VoicePromptPreparationService {
  constructor(
    @Optional() private readonly skillRuntime?: SkillRuntimeService,
    @Optional() private readonly promptsService?: PromptsService,
    @Optional()
    private readonly enhancementService?: MediaPromptEnhancementService,
  ) {}

  prepare(
    user: User,
    dto: GenerateVoiceDto,
    model: string,
  ): Promise<PreparedVoicePrompt> {
    return prepareVoiceStructuredPrompt({
      dto,
      enhancementService: this.enhancementService,
      model,
      promptsService: this.promptsService,
      user,
    });
  }

  async applySpokenSkills(params: VoiceSkillContext): Promise<string> {
    if (!params.requestedSkillSlugs?.length) return params.text;
    if (!this.skillRuntime) {
      throw new HttpException(
        {
          detail: 'Selected skills are unavailable for this voice generation',
          title: 'Skill unavailable',
        },
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.skillRuntime.applyAuthorizedSkillPrompt({
      actorUserId: params.userId,
      brandId: params.brandId,
      modality: 'audio',
      organizationId: params.organizationId,
      ...(params.pinnedSkills?.length
        ? { pinnedSkills: params.pinnedSkills }
        : {}),
      prompt: params.text,
      requestedSkillSlugs: params.requestedSkillSlugs,
    });
  }

  async collectSkillPins(
    params: VoiceSkillContext,
  ): Promise<PinnedRuntimeSkill[]> {
    if (params.pinnedSkills && params.pinnedSkills.length > 0) {
      return params.pinnedSkills;
    }
    if (
      !this.skillRuntime ||
      !params.brandId ||
      !params.requestedSkillSlugs?.length
    ) {
      return [];
    }
    return this.skillRuntime.collectAuthorizedPins({
      actorUserId: params.userId,
      brandId: params.brandId,
      modality: 'audio',
      organizationId: params.organizationId,
      requestedSkillSlugs: params.requestedSkillSlugs,
    });
  }
}
