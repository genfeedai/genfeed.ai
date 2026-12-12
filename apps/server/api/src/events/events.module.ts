import { BetterAuthModule } from '@api/auth/better-auth/better-auth.module';
import { UserSetupModule } from '@api/collections/users/user-setup.module';
import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { EventCheckoutService } from '@api/events/event-checkout.service';
import { EventClaimListener } from '@api/events/event-claim.listener';
import { EventClaimService } from '@api/events/event-claim.service';
import { EventDeliveryEmailService } from '@api/events/event-delivery-email.service';
import { EventFilmCheckpointService } from '@api/events/event-film-checkpoint.service';
import { EventFilmEmailService } from '@api/events/event-film-email.service';
import { EventFilmFulfilmentService } from '@api/events/event-film-fulfilment.service';
import { EventFilmMediaService } from '@api/events/event-film-media.service';
import { EventFilmRemindersService } from '@api/events/event-film-reminders.service';
import { EventFilmsService } from '@api/events/event-films.service';
import { EventFulfilmentService } from '@api/events/event-fulfilment.service';
import { EventImageGeneratorService } from '@api/events/event-image-generator.service';
import { EventLibraryImportService } from '@api/events/event-library-import.service';
import { EventOrderLinkService } from '@api/events/event-order-link.service';
import { EventOrdersService } from '@api/events/event-orders.service';
import { EventPurchaseQueueService } from '@api/events/event-purchase-queue.service';
import { EventTurnstileService } from '@api/events/event-turnstile.service';
import { EventUploadsService } from '@api/events/event-uploads.service';
import { PublicEventsController } from '@api/events/public-events.controller';
import { ServerFunnelCaptureModule } from '@api/services/analytics/server-funnel-capture.module';
import { ApiKeyHelperModule } from '@api/services/api-key/api-key-helper.module';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { FileQueueModule } from '@api/services/files-microservice/queue/file-queue.module';
import { ElevenLabsModule } from '@api/services/integrations/elevenlabs/elevenlabs.module';
import { FalModule } from '@api/services/integrations/fal/fal.module';
import { OpenRouterModule } from '@api/services/integrations/openrouter/openrouter.module';
import { ReplicateModule } from '@api/services/integrations/replicate/replicate.module';
import { StripeModule } from '@api/services/integrations/stripe/stripe.module';
import { NotificationsModule } from '@api/services/notifications/notifications.module';
import { EVENT_PURCHASE_QUEUE } from '@genfeedai/contracts/queue';
import { HttpModule } from '@nestjs/axios';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

/**
 * Event pages (genfeed.ai/christmas): a visitor uploads a photo, pays once
 * with no account, and opens the generated photos on a private emailed link.
 */
@Module({
  controllers: [PublicEventsController],
  exports: [EventFulfilmentService],
  imports: [
    BullModule.registerQueue({ name: EVENT_PURCHASE_QUEUE }),
    FileQueueModule,
    ElevenLabsModule,
    FalModule,
    OpenRouterModule,
    ApiKeyHelperModule,
    BetterAuthModule,
    FilesClientModule,
    HttpModule.register({ timeout: DEFAULT_HTTP_TIMEOUT_MS }),
    NotificationsModule,
    ReplicateModule,
    ServerFunnelCaptureModule,
    StripeModule,
    UserSetupModule,
  ],
  providers: [
    EventPurchaseQueueService,
    EventFilmEmailService,
    EventFilmRemindersService,
    EventFilmFulfilmentService,
    EventFilmCheckpointService,
    EventFilmsService,
    EventFilmMediaService,
    EventCheckoutService,
    EventClaimListener,
    EventClaimService,
    EventDeliveryEmailService,
    EventFulfilmentService,
    EventImageGeneratorService,
    EventLibraryImportService,
    EventOrderLinkService,
    EventOrdersService,
    EventTurnstileService,
    EventUploadsService,
  ],
})
export class EventsModule {}
