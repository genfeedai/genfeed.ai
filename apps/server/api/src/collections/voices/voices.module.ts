/**
 * Voices Module
 * AI voice generation: text-to-speech, voice cloning, voice profile management,
 * audio file storage, and voice characteristic customization.
 */
import { ActivitiesModule } from '@api/collections/activities/activities.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { IngredientsModule } from '@api/collections/ingredients/ingredients.module';
import { MetadataModule } from '@api/collections/metadata/metadata.module';
import { ModelsModule } from '@api/collections/models/models.module';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { PromptsModule } from '@api/collections/prompts/prompts.module';
import { VoicesController } from '@api/collections/voices/controllers/voices.controller';
import { VoicesAccountController } from '@api/collections/voices/controllers/voices-account.controller';
import { VoicesCatalogController } from '@api/collections/voices/controllers/voices-catalog.controller';
import { VoicesOperationsController } from '@api/collections/voices/controllers/voices-operations.controller';
import { ElevenLabsAccountVoicesService } from '@api/collections/voices/services/elevenlabs-account-voices.service';
import { ElevenLabsSpeechBindingService } from '@api/collections/voices/services/elevenlabs-speech-binding.service';
import { ExternalVoiceCatalogService } from '@api/collections/voices/services/external-voice-catalog.service';
import { SpeechModelService } from '@api/collections/voices/services/speech-model.service';
import { VoiceActionClaimService } from '@api/collections/voices/services/voice-action-claim.service';
import { VoiceChangeService } from '@api/collections/voices/services/voice-change.service';
import { VoiceCloneService } from '@api/collections/voices/services/voice-clone.service';
import { VoiceCreditsService } from '@api/collections/voices/services/voice-credits.service';
import { VoiceGenerationService } from '@api/collections/voices/services/voice-generation.service';
import { VoiceLibraryService } from '@api/collections/voices/services/voice-library.service';
import { VoicePromptPreparationService } from '@api/collections/voices/services/voice-prompt-preparation.service';
import { VoicesService } from '@api/collections/voices/services/voices.service';
import { VotesModule } from '@api/collections/votes/votes.module';
import { WorkflowsCoreModule } from '@api/collections/workflows/workflows-core.module';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { QueuesModule } from '@api/queues/core/queues.module';
import { ByokModule } from '@api/services/byok/byok.module';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { MediaPromptEnhancementModule } from '@api/services/harness/media-prompt-enhancement.module';
import { ElevenLabsModule } from '@api/services/integrations/elevenlabs/elevenlabs.module';
import { HeyGenModule } from '@api/services/integrations/heygen/heygen.module';
import { ManagedInferenceRuntimeModule } from '@api/services/integrations/managed-inference-runtime/managed-inference-runtime.module';
import { NotificationsPublisherModule } from '@api/services/notifications/publisher/notifications-publisher.module';
import { RouterModule } from '@api/services/router/router.module';
import { SkillRuntimeModule } from '@api/services/skill-runtime/skill-runtime.module';
import { FailedGenerationModule } from '@api/shared/services/failed-generation/failed-generation.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [
    VoicesController,
    VoicesAccountController,
    VoicesCatalogController,
    VoicesOperationsController,
  ],
  exports: [
    ElevenLabsAccountVoicesService,
    ExternalVoiceCatalogService,
    VoiceChangeService,
    VoiceCreditsService,
    VoicePromptPreparationService,
    VoiceGenerationService,
    VoicesService,
  ],
  imports: [
    PlatformSettingsModule,
    ActivitiesModule,
    IngredientsModule,
    MetadataModule,
    CreditsModule,
    ModelsModule,

    ByokModule,
    ElevenLabsModule,
    FailedGenerationModule,
    FilesClientModule,
    MediaPromptEnhancementModule,
    PromptsModule,
    ManagedInferenceRuntimeModule,
    HeyGenModule,
    NotificationsPublisherModule,
    QueuesModule,
    RouterModule,
    SkillRuntimeModule,
    VotesModule,
    WorkflowsCoreModule,
  ],
  providers: [
    ElevenLabsAccountVoicesService,
    ElevenLabsSpeechBindingService,
    ExternalVoiceCatalogService,
    SpeechModelService,
    VoiceActionClaimService,
    VoiceChangeService,
    VoiceCloneService,
    VoiceCreditsService,
    VoicePromptPreparationService,
    VoiceGenerationService,
    VoiceLibraryService,
    VoicesService,
    CreditsGuard,
    CreditsInterceptor,
  ],
})
export class VoicesModule {}
