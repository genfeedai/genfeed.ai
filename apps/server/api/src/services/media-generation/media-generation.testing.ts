import { ReplicateImageGenerationProviderAdapter } from '@api/collections/images/services/providers/replicate-image-generation-provider.adapter';
import { ReplicateVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/replicate-video-generation-provider.adapter';
import type { ApiKeyHelperService } from '@api/services/api-key/api-key-helper.service';
import type { ElevenLabsService } from '@api/services/integrations/elevenlabs/services/elevenlabs.service';
import type { FalService } from '@api/services/integrations/fal/services/fal.service';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { MediaGenerationService } from '@api/services/media-generation/media-generation.service';
import type { LoggerService } from '@libs/logger/logger.service';

/**
 * The real shared service and provider adapters around fake provider clients,
 * so a spec proves what reaches the provider.
 */
export function createMediaGenerationService(
  replicate: ReplicateService,
  speech: Partial<ElevenLabsService> = {},
  fal: Partial<FalService> = { isConfigured: () => false },
): MediaGenerationService {
  return new MediaGenerationService(
    new ReplicateImageGenerationProviderAdapter(replicate),
    new ReplicateVideoGenerationProviderAdapter(replicate),
    replicate,
    speech as ElevenLabsService,
    fal as FalService,
    { getApiKey: () => 'test-key' } as unknown as ApiKeyHelperService,
    { warn: () => {} } as unknown as LoggerService,
  );
}
