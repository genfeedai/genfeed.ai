import type {
  DispatchVideoGenerationParams,
  VideoGenerationProviderAdapter,
  VideoGenerationProviderResult,
} from '@api/collections/videos/services/video-generation.types';
import { FliqService } from '@api/services/integrations/fliq/fliq.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class FliqVideoGenerationProviderAdapter
  implements VideoGenerationProviderAdapter
{
  readonly provider = 'fliq' as const;

  constructor(private readonly fliq: FliqService) {}

  supports(_model: string, provider?: string): boolean {
    return provider === 'fliq';
  }

  async generate(
    params: DispatchVideoGenerationParams,
  ): Promise<VideoGenerationProviderResult> {
    if (params.apiKeyOverride)
      throw new Error('Provider-bound credentials cannot be forwarded to Fliq');
    const externalId = await this.fliq.submitVideo(
      params.modelEndpoint ?? params.model,
      params.promptParams,
      params.onProviderSubmissionStarted,
    );
    return {
      completion: 'polling',
      externalId,
      provider: this.provider,
    };
  }
}
