import type {
  DispatchVideoGenerationParams,
  VideoGenerationProviderAdapter,
  VideoGenerationProviderResult,
} from '@api/collections/videos/services/video-generation.types';
import { KlingAIService } from '@api/services/integrations/klingai/services/klingai.service';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class KlingAiVideoGenerationProviderAdapter
  implements VideoGenerationProviderAdapter
{
  readonly provider = 'klingai' as const;

  constructor(private readonly klingAiService: KlingAIService) {}

  supports(model: string): boolean {
    return model === MODEL_KEYS.KLINGAI_V2;
  }

  async generate(
    params: DispatchVideoGenerationParams,
  ): Promise<VideoGenerationProviderResult> {
    if (params.apiKeyOverride)
      throw new Error('Native Kling video does not support BYOK credentials');
    const externalId = await this.klingAiService.queueGenerateTextToVideo(
      params.prompt,
      {
        height: params.height,
        model: params.model,
        width: params.width,
      },
      undefined,
      params.onProviderSubmissionStarted,
    );
    return {
      completion: 'polling',
      externalId,
      provider: this.provider,
    };
  }
}
