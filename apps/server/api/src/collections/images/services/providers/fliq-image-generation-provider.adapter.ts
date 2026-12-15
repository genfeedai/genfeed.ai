import type {
  ImageGenerationProviderAdapter,
  ImageGenerationProviderRequest,
  PreparedImageGenerationProvider,
} from '@api/collections/images/services/image-generation.types';
import { FliqService } from '@api/services/integrations/fliq/fliq.service';
import { hasFliqCredentialBinding } from '@api/services/integrations/fliq/fliq-key-validation';
import { Traced } from '@libs/tracing/traced';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';

/**
 * Runs a routed Fliq image offer. The offer input adapter already refused
 * references, a seed and sizes Fliq cannot serve, so a request that reaches
 * here carries the reviewed `size`; anything else is a contract change.
 */
@Traced()
@Injectable()
export class FliqImageGenerationProviderAdapter
  implements ImageGenerationProviderAdapter
{
  readonly provider = 'fliq' as const;

  constructor(private readonly fliqService: FliqService) {}

  async prepare(
    request: ImageGenerationProviderRequest,
  ): Promise<PreparedImageGenerationProvider> {
    const size = request.routedInput?.size;
    const model = request.modelEndpoint;
    if (
      typeof size !== 'string' ||
      !model ||
      !hasFliqCredentialBinding(request)
    )
      throw new ServiceUnavailableException(
        'Fliq image generation needs a routed offer and a Fliq credential',
      );

    return {
      tracksSubmissionStarted: true,
      additionalActivityFailure: 'ignore',
      additionalFailureLabel: 'FliqService generateImage (additional output)',
      additionalPlaceholderFailureLabel: 'Fliq',
      completionKind: 'background-only',
      failureLabel: 'FliqService generateImage',
      generate: async () => {
        const url = await this.fliqService.generateImage(
          model,
          { prompt: request.prompt, size },
          request.onProviderSubmissionStarted,
          request.abortSignal,
          request.apiKeyOverride,
        );
        return {
          outputUrls: [url],
          externalId: url,
          kind: 'external-id',
          promptId: request.promptId,
        };
      },
      outputStrategy: 'sequential',
      trackAdditionalOutputsInResponse: true,
    };
  }
}
