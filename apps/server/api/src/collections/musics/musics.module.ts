/**
 * Musics Module
 * AI music generation: background music creation, music track management,
mood-based music selection, and audio file storage.
 */
import { ActivitiesModule } from '@api/collections/activities/activities.module';
import { BrandsCoreModule } from '@api/collections/brands/brands-core.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { FoldersModule } from '@api/collections/folders/folders.module';
import { IngredientsModule } from '@api/collections/ingredients/ingredients.module';
import { MetadataModule } from '@api/collections/metadata/metadata.module';
import { ModelsModule } from '@api/collections/models/models.module';
import { MusicsController } from '@api/collections/musics/controllers/musics.controller';
import { MusicsOperationsController } from '@api/collections/musics/controllers/musics-operations.controller';
import { MusicsUploadController } from '@api/collections/musics/controllers/musics-upload.controller';
import { MusicGenerationService } from '@api/collections/musics/services/music-generation.service';
import { MusicGenerationCreditsService } from '@api/collections/musics/services/music-generation-credits.service';
import { MusicGenerationNotificationsService } from '@api/collections/musics/services/music-generation-notifications.service';
import { MusicGenerationProviderRegistryService } from '@api/collections/musics/services/music-generation-provider-registry.service';
import { MusicPromptService } from '@api/collections/musics/services/music-prompt.service';
import { MusicsService } from '@api/collections/musics/services/musics.service';
import { FalMusicGenerationProviderAdapter } from '@api/collections/musics/services/providers/fal-music-generation-provider.adapter';
import { MurekaMusicGenerationProviderAdapter } from '@api/collections/musics/services/providers/mureka-music-generation-provider.adapter';
import { ReplicateMusicGenerationProviderAdapter } from '@api/collections/musics/services/providers/replicate-music-generation-provider.adapter';
import { OrganizationSettingsModule } from '@api/collections/organization-settings/organization-settings.module';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { PromptsModule } from '@api/collections/prompts/prompts.module';
import { WebhooksMediaModule } from '@api/endpoints/webhooks/webhooks-media.module';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { ModelsGuard } from '@api/helpers/guards/models/models.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { ByokModule } from '@api/services/byok/byok.module';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { ContentHarnessModule } from '@api/services/harness/harness.module';
import { MediaPromptEnhancementModule } from '@api/services/harness/media-prompt-enhancement.module';
import { FalModule } from '@api/services/integrations/fal/fal.module';
import { MurekaModule } from '@api/services/integrations/mureka/mureka.module';
import { ReplicateModule } from '@api/services/integrations/replicate/replicate.module';
import { PromptBuilderModule } from '@api/services/prompt-builder/prompt-builder.module';
import { RouterModule } from '@api/services/router/router.module';
import { SkillRuntimeModule } from '@api/services/skill-runtime/skill-runtime.module';
import { FailedGenerationModule } from '@api/shared/services/failed-generation/failed-generation.module';
import { IngredientCompletionModule } from '@api/shared/services/poll-until/ingredient-completion.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [
    MusicsController,
    MusicsOperationsController,
    MusicsUploadController,
  ],
  exports: [
    MusicGenerationProviderRegistryService,
    MusicGenerationService,
    MusicsService,
  ],
  imports: [
    PlatformSettingsModule,
    ActivitiesModule,
    BrandsCoreModule,
    ByokModule,
    CreditsModule,
    ContentHarnessModule,
    FoldersModule,
    MediaPromptEnhancementModule,
    FailedGenerationModule,
    FalModule,
    FilesClientModule,
    IngredientsModule,
    MetadataModule,
    ModelsModule,
    MurekaModule,
    OrganizationSettingsModule,
    PromptBuilderModule,
    PromptsModule,
    ReplicateModule,
    RouterModule,
    SkillRuntimeModule,
    IngredientCompletionModule,
    WebhooksMediaModule,
  ],
  providers: [
    MusicsService,
    MusicGenerationNotificationsService,
    MusicGenerationProviderRegistryService,
    FalMusicGenerationProviderAdapter,
    MurekaMusicGenerationProviderAdapter,
    ReplicateMusicGenerationProviderAdapter,
    MusicPromptService,
    MusicGenerationCreditsService,
    MusicGenerationService,
    CreditsGuard,
    ModelsGuard,
    CreditsInterceptor,
  ],
})
export class MusicsModule {}
