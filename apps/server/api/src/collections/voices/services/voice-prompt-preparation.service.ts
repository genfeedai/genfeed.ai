import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { PromptsService } from '@api/collections/prompts/services/prompts.service';
import type { GenerateVoiceDto } from '@api/collections/voices/dto/generate-voice.dto';
import {
  type PreparedVoicePrompt,
  prepareVoiceStructuredPrompt,
} from '@api/collections/voices/services/voice-prompt-preparation.util';
import { MediaPromptEnhancementService } from '@api/services/harness/media-prompt-enhancement.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

/**
 * Owns structured voice prompt preparation (verbatim-by-default) and Prompt
 * persistence for `VoiceGenerationService`.
 */
@Traced()
@Injectable()
export class VoicePromptPreparationService {
  constructor(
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
}
