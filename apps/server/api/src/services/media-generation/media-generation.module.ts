import { ReplicateImageGenerationProviderAdapter } from '@api/collections/images/services/providers/replicate-image-generation-provider.adapter';
import { ReplicateVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/replicate-video-generation-provider.adapter';
import { ApiKeyHelperModule } from '@api/services/api-key/api-key-helper.module';
import { ElevenLabsModule } from '@api/services/integrations/elevenlabs/elevenlabs.module';
import { FalModule } from '@api/services/integrations/fal/fal.module';
import { ReplicateModule } from '@api/services/integrations/replicate/replicate.module';
import { MediaGenerationService } from '@api/services/media-generation/media-generation.service';
import { createServiceModule } from '@api/shared/service-module.factory';

export const MediaGenerationModule = createServiceModule(
  MediaGenerationService,
  {
    additionalImports: [
      ApiKeyHelperModule,
      ElevenLabsModule,
      FalModule,
      ReplicateModule,
    ],
    additionalProviders: [
      ReplicateImageGenerationProviderAdapter,
      ReplicateVideoGenerationProviderAdapter,
    ],
  },
);
