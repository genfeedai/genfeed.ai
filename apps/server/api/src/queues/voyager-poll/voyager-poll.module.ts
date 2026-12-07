import { IngredientsModule } from '@api/collections/ingredients/ingredients.module';
import { WebhooksCoreModule } from '@api/endpoints/webhooks/webhooks-core.module';
import { ByokModule } from '@api/services/byok/byok.module';
import { VoyagerModule } from '@api/services/integrations/voyager/voyager.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

/**
 * Wires the worker-owned VoyagerPollProcessor. Queue registration lives in
 * the API (`queues/core/queues.module.ts`) and workers
 * (`workers/src/queues/queues.module.ts`) queue modules.
 */
@Module({
  exports: [ByokModule, IngredientsModule, VoyagerModule, WebhooksCoreModule],
  imports: [
    ByokModule,
    IngredientsModule,
    LoggerModule,
    VoyagerModule,
    WebhooksCoreModule,
  ],
})
export class VoyagerPollModule {}
