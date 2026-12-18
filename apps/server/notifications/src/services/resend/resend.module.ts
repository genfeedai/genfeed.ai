import { EMAIL_BATCH_CONTENT_TYPE } from '@genfeedai/contracts/interfaces';
import {
  type MiddlewareConsumer,
  Module,
  type NestModule,
  RequestMethod,
} from '@nestjs/common';
import { InternalApiKeyGuard } from '@notifications/guards/internal-api-key.guard';
import { EmailDeliveriesController } from '@notifications/services/resend/email-deliveries.controller';
import { ResendService } from '@notifications/services/resend/resend.service';
import { SharedModule } from '@notifications/shared/shared.module';
import { json } from 'express';

@Module({
  controllers: [EmailDeliveriesController],
  exports: [ResendService],
  imports: [SharedModule],
  providers: [InternalApiKeyGuard, ResendService],
})
export class ResendModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Limit the larger parser to this route and media type. Other requests
    // retain the default Nest JSON body limit.
    consumer
      .apply(json({ limit: '10mb', type: EMAIL_BATCH_CONTENT_TYPE }))
      .forRoutes({
        method: RequestMethod.POST,
        path: 'internal/email-deliveries/batch',
      });
  }
}
