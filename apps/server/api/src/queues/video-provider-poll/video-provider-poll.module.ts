import { CreditsModule } from '@api/collections/credits/credits.module';
import { IngredientsModule } from '@api/collections/ingredients/ingredients.module';
import { WebhooksCoreModule } from '@api/endpoints/webhooks/webhooks-core.module';
import { ByokModule } from '@api/services/byok/byok.module';
import { BeatApiModule } from '@api/services/integrations/beatapi/beatapi.module';
import { FalModule } from '@api/services/integrations/fal/fal.module';
import { FliqModule } from '@api/services/integrations/fliq/fliq.module';
import { HeyGenModule } from '@api/services/integrations/heygen/heygen.module';
import { KlingAIModule } from '@api/services/integrations/klingai/klingai.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

@Module({
  imports: [
    ByokModule,
    FalModule,
    FliqModule,
    BeatApiModule,
    HeyGenModule,
    KlingAIModule,
    WebhooksCoreModule,
    IngredientsModule,
    CreditsModule,
    LoggerModule,
  ],
  exports: [
    ByokModule,
    FalModule,
    FliqModule,
    BeatApiModule,
    HeyGenModule,
    KlingAIModule,
    WebhooksCoreModule,
    IngredientsModule,
    CreditsModule,
    LoggerModule,
  ],
})
export class VideoProviderPollModule {}
