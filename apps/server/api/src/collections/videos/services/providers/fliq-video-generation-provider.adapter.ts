import type {
  DispatchVideoGenerationParams,
  VideoGenerationProviderAdapter,
  VideoGenerationProviderResult,
} from '@api/collections/videos/services/video-generation.types';
import { FliqService } from '@api/services/integrations/fliq/fliq.service';
import { hasFliqCredentialBinding } from '@api/services/integrations/fliq/fliq-key-validation';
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
    if (!hasFliqCredentialBinding(params))
      throw new Error('Fliq video generation requires a Fliq credential');
    if (params.apiKeyOverride && !params.onProviderSubmissionStarted)
      throw new Error('Fliq BYOK requires a submission binding');
    const externalId = await this.fliq.submitVideo(
      params.modelEndpoint ?? params.model,
      params.promptParams,
      params.onProviderSubmissionStarted,
      params.apiKeyOverride,
    );
    return {
      completion: 'polling',
      externalId,
      provider: this.provider,
    };
  }
}
