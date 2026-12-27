import { ApiKeysModule } from '@api/collections/api-keys/api-keys.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { ModelsModule } from '@api/collections/models/models.module';
import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { ManagedInferenceController } from '@api/endpoints/v1/managed-inference/managed-inference.controller';
import { ManagedInferenceService } from '@api/endpoints/v1/managed-inference/managed-inference.service';
import { ManagedInferenceClientService } from '@api/endpoints/v1/managed-inference/managed-inference-client.service';
import { AssignedBrandsModule } from '@api/helpers/guards/assigned-brands/assigned-brands.module';
import { FalModule } from '@api/services/integrations/fal/fal.module';
import { LeonardoAIModule } from '@api/services/integrations/leonardoai/leonardoai.module';
import { ManagedInferenceRuntimeModule } from '@api/services/integrations/managed-inference-runtime/managed-inference-runtime.module';
import { ReplicateModule } from '@api/services/integrations/replicate/replicate.module';
import { PollUntilModule } from '@api/shared/services/poll-until/poll-until.module';
import { ConfigModule } from '@libs/config/config.module';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';

@Module({
  controllers: [ManagedInferenceController],
  exports: [ManagedInferenceClientService],
  imports: [
    ApiKeysModule,
    AssignedBrandsModule,
    ConfigModule,
    CreditsModule,
    FalModule,
    ManagedInferenceRuntimeModule,
    HttpModule.register({ timeout: DEFAULT_HTTP_TIMEOUT_MS }),
    LeonardoAIModule,
    ModelsModule,
    PollUntilModule,
    ReplicateModule,
  ],
  providers: [ManagedInferenceClientService, ManagedInferenceService],
})
export class ManagedInferenceModule {}
