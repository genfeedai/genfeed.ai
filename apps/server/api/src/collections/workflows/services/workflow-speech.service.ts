import { ElevenLabsAccountVoicesService } from '@api/collections/voices/services/elevenlabs-account-voices.service';
import {
  requireSpeechModel,
  SpeechModelService,
} from '@api/collections/voices/services/speech-model.service';
import { VoiceCreditsService } from '@api/collections/voices/services/voice-credits.service';
import type { WorkflowSpeechEstimate } from '@api/collections/workflows/workflow-credit-estimate.interface';
import type {
  PreparedWorkflowSpeech,
  WorkflowSpeechEstimateRequest,
  WorkflowSpeechRequest,
} from '@api/collections/workflows/workflow-speech.interface';
import { ApiKeyHelperService } from '@api/services/api-key/api-key-helper.service';
import { ApiKeyCategory, VoiceProvider } from '@genfeedai/contracts';
import { countSpeechCharacters } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

/** The text length a price assumes while an earlier step still has to write it. */
export const ESTIMATED_SPEECH_CHARACTERS = 1000;

/** Prices and prepares workflow speech spoken on Genfeed's ElevenLabs key. */
@Traced()
@Injectable()
export class WorkflowSpeechService {
  constructor(
    private readonly accountVoices: ElevenLabsAccountVoicesService,
    private readonly speechModels: SpeechModelService,
    private readonly voiceCredits: VoiceCreditsService,
    private readonly apiKeys: ApiKeyHelperService,
    private readonly loggerService: LoggerService,
  ) {}

  /** Everything one paid call needs, checked before any credits are held. */
  async prepare(
    request: WorkflowSpeechRequest,
  ): Promise<PreparedWorkflowSpeech> {
    const apiKey = this.apiKeys.getApiKey(ApiKeyCategory.ELEVENLABS);
    if (!apiKey) {
      throw new BadRequestException(
        'Connect your ElevenLabs account in Settings → Integrations to use ElevenLabs voices.',
      );
    }
    const { externalVoiceId } =
      await this.accountVoices.resolvePlatformSpeechVoice(
        request.organizationId,
        request.voiceId,
      );
    const { credits, providerModelId } = await this.quote(
      request,
      countSpeechCharacters(request.text),
    );
    return { apiKey, credits, externalVoiceId, providerModelId };
  }

  /** The price before a run; without a text yet it assumes a typical length. */
  async estimate(
    request: WorkflowSpeechEstimateRequest,
  ): Promise<WorkflowSpeechEstimate> {
    const isEstimate = !request.text;
    try {
      const { credits } = await this.quote(
        request,
        request.text
          ? countSpeechCharacters(request.text)
          : ESTIMATED_SPEECH_CHARACTERS,
      );
      return { credits, isEstimate };
    } catch (error: unknown) {
      this.loggerService.warn('Workflow speech could not be priced', {
        error,
        organizationId: request.organizationId,
      });
      return { credits: null, isEstimate: false };
    }
  }

  private async quote(
    request: WorkflowSpeechEstimateRequest,
    characters: number,
  ): Promise<{ credits: number; providerModelId: string }> {
    const { brandId, model, organizationId, text = '' } = request;
    const modelKey = await this.speechModels.resolveKey(
      { brandId, organizationId },
      { model, text, voiceProvider: VoiceProvider.ELEVENLABS },
    );
    const { maxCharacters, providerModelId } = requireSpeechModel(modelKey);
    if (characters > maxCharacters) {
      throw new BadRequestException(
        `This voice model speaks at most ${maxCharacters.toLocaleString('en-US')} characters per request.`,
      );
    }
    const quote = await this.voiceCredits.quoteSpeech({
      characters,
      modelKey,
      organizationId,
      provider: 'elevenlabs',
    });
    return { credits: quote.credits, providerModelId };
  }
}
