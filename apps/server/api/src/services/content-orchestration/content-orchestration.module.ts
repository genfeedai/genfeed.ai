import { BrandsModule } from '@api/collections/brands/brands.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { IngredientsModule } from '@api/collections/ingredients/ingredients.module';
import { MetadataModule } from '@api/collections/metadata/metadata.module';
import { ModelsModule } from '@api/collections/models/models.module';
import { MusicsModule } from '@api/collections/musics/musics.module';
import { PersonasModule } from '@api/collections/personas/personas.module';
import { WorkflowsCoreModule } from '@api/collections/workflows/workflows-core.module';
import { ByokModule } from '@api/services/byok/byok.module';
import { ContentOrchestrationService } from '@api/services/content-orchestration/content-orchestration.service';
import { PipelineChargeService } from '@api/services/content-orchestration/pipeline-charge.service';
import { StepExecutorService } from '@api/services/content-orchestration/step-executor.service';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { ElevenLabsModule } from '@api/services/integrations/elevenlabs/elevenlabs.module';
import { FalModule } from '@api/services/integrations/fal/fal.module';
import { HiggsFieldModule } from '@api/services/integrations/higgsfield/higgsfield.module';
import { ManagedInferenceRuntimeModule } from '@api/services/integrations/managed-inference-runtime/managed-inference-runtime.module';
import { ReplicateModule } from '@api/services/integrations/replicate/replicate.module';
import { MediaUrlsModule } from '@api/services/media-urls/media-urls.module';
import { PersonaContentModule } from '@api/services/persona-content/persona-content.module';
import { SharedModule } from '@api/shared/shared.module';
import { ConfigModule } from '@libs/config/config.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

@Module({
  exports: [ContentOrchestrationService],
  imports: [
    ConfigModule,
    LoggerModule,
    ByokModule,
    BrandsModule,
    CreditsModule,
    ElevenLabsModule,
    FalModule,
    ManagedInferenceRuntimeModule,
    HiggsFieldModule,
    ReplicateModule,
    PersonaContentModule,
    PersonasModule,
    IngredientsModule,
    MetadataModule,
    ModelsModule,
    MusicsModule,
    FilesClientModule,
    MediaUrlsModule,
    SharedModule,
    WorkflowsCoreModule,
  ],
  providers: [
    ContentOrchestrationService,
    PipelineChargeService,
    StepExecutorService,
  ],
})
export class ContentOrchestrationModule {}
