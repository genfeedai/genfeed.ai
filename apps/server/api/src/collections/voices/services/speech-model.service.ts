import type { GenerateVoiceDto } from '@api/collections/voices/dto/generate-voice.dto';
import { MediaTaskModelService } from '@api/services/router/media-task-model.service';
import { RouterService } from '@api/services/router/router.service';
import {
  ModelCategory,
  RouterPriority,
  VoiceProvider,
} from '@genfeedai/contracts';
import {
  getVoiceSpeechModel,
  SPEECH_VOICE_PROVIDERS,
  speaksAtSpeed,
  type VoiceSpeechModel,
  voiceSpeechModelKeysFor,
} from '@genfeedai/contracts/constants';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

export type SpeechScope = { brandId?: string; organizationId: string };

export function requireSpeechModel(model: string): VoiceSpeechModel {
  const speechModel = getVoiceSpeechModel(model);
  if (!speechModel)
    throw new BadRequestException(`${model} is not a speech model`);
  return speechModel;
}

function speedRefusal(voiceProvider: VoiceProvider, speed: number): string {
  const ranges = voiceSpeechModelKeysFor(voiceProvider).flatMap((key) => {
    const { speedRange } = requireSpeechModel(key);
    return speedRange
      ? [`${key} (${speedRange.min} to ${speedRange.max})`]
      : [];
  });
  return `This voice cannot be spoken at speed ${speed}. Models that change speed: ${ranges.join(', ')}.`;
}

/** Picks the model that speaks a request, for the quote and the run alike. */
@Traced()
@Injectable()
export class SpeechModelService {
  constructor(
    private readonly mediaTaskModel: MediaTaskModelService,
    private readonly routerService: RouterService,
  ) {}

  /**
   * An explicit model must speak the voice's catalog, and a saved default is
   * used when it can; Auto routes among the speech models that can. A chosen
   * speed counts: a model that would ignore or refuse it cannot. Every
   * choice goes through the router so the row is enabled for the workspace and
   * priceable.
   */
  async resolveKey(scope: SpeechScope, dto: GenerateVoiceDto): Promise<string> {
    const voiceProvider = dto.voiceProvider ?? VoiceProvider.ELEVENLABS;
    if (!SPEECH_VOICE_PROVIDERS.includes(voiceProvider))
      throw new BadRequestException(
        `Speech generation does not support ${voiceProvider} voices`,
      );
    const explicitModel = dto.autoSelectModel ? undefined : dto.model;
    if (
      explicitModel &&
      requireSpeechModel(explicitModel).voiceProvider !== voiceProvider
    )
      throw new BadRequestException(
        `${explicitModel} cannot speak this voice. Pick a matching voice or model.`,
      );
    const { speed = 1 } = dto;
    const eligibleModelKeys = voiceSpeechModelKeysFor(voiceProvider).filter(
      (key) => speaksAtSpeed(requireSpeechModel(key), speed),
    );
    if (
      eligibleModelKeys.length === 0 ||
      (explicitModel && !eligibleModelKeys.includes(explicitModel))
    )
      throw new BadRequestException(speedRefusal(voiceProvider, speed));
    const { brandId, organizationId } = scope;
    const namedModel = dto.autoSelectModel
      ? undefined
      : (explicitModel ??
        (await this.mediaTaskModel.savedDefault('voice', {
          brandId,
          eligibleModelKeys,
          organizationId,
        })));
    const recommendation = await this.routerService.selectModel({
      category: ModelCategory.VOICE,
      eligibleModelKeys: namedModel ? [namedModel] : eligibleModelKeys,
      organizationId,
      prioritize: dto.prioritize ?? RouterPriority.BALANCED,
      prompt: dto.text,
    });
    return recommendation.selectedModel;
  }
}
