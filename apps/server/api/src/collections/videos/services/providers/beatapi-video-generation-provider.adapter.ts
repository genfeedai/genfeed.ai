import type {
  DispatchVideoGenerationParams,
  VideoGenerationProviderAdapter,
  VideoGenerationProviderResult,
} from '@api/collections/videos/services/video-generation.types';
import { BeatApiService } from '@api/services/integrations/beatapi/beatapi.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class BeatApiVideoGenerationProviderAdapter
  implements VideoGenerationProviderAdapter
{
  readonly provider = 'beatapi' as const;

  constructor(private readonly beatapi: BeatApiService) {}

  supports(_model: string, provider?: string): boolean {
    return provider === 'beatapi';
  }

  async generate(
    params: DispatchVideoGenerationParams,
  ): Promise<VideoGenerationProviderResult> {
    if (params.apiKeyOverride)
      throw new Error(
        'Provider-bound credentials cannot be forwarded to BeatAPI',
      );
    if (!params.isRoutedOffer || params.imageUrl)
      throw new Error('BeatAPI requires a reviewed text-to-video offer');
    const url = await this.beatapi.generateVideo(
      params.modelEndpoint ?? params.model,
      params.promptParams,
      params.onProviderSubmissionStarted,
      params.abortSignal,
      params.idempotencyKey,
      params.onProviderJobQueued,
    );
    return {
      completion: 'remote-output',
      externalId: url,
      provider: this.provider,
    };
  }
}
