import { CredentialCryptoService } from '@api/collections/credentials/services/credential-crypto.service';
import { NewsletterProviderEventsService } from '@api/collections/newsletter-sends/services/newsletter-provider-events.service';
import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { SERVER_TOKENS } from '@api/server.dependencies';
import { ActivityRecordingModule } from '@api/services/activity-recording/activity-recording.module';
import { AgentReportDeliveryModule } from '@api/services/agent-reports/agent-report-delivery.module';
import { EmailMediaModule } from '@api/services/email-media/email-media.module';
import { EmailPerformanceController } from '@api/services/email-performance/email-performance.controller';
import { EmailPerformanceService } from '@api/services/email-performance/email-performance.service';
import { EmailPerformanceReportService } from '@api/services/email-performance/email-performance-report.service';
import { LifecycleEmailDeliveryService } from '@api/services/lifecycle-emails/lifecycle-email-delivery.service';
import { SystemEmailEligibilityService } from '@api/services/lifecycle-emails/system-email-eligibility.service';
import { AgentWakeDeliveryService } from '@api/services/notifications/agent-wake/agent-wake-delivery.service';
import { AgentWakeTargetsService } from '@api/services/notifications/agent-wake/agent-wake-targets.service';
import { NotificationInboxService } from '@api/services/notifications/inbox/notification-inbox.service';
import { NotificationsService } from '@api/services/notifications/notifications.service';
import { PushDevicesService } from '@api/services/notifications/push-devices/push-devices.service';
import { SocialReplyNotificationService } from '@api/services/notifications/social-reply-notifications/social-reply-notification.service';
import { NotificationPreferenceService } from '@api/services/notifications/workflow-notifications/notification-preference.service';
import { PushDeliveryService } from '@api/services/notifications/workflow-notifications/push-delivery.service';
import { WorkflowNotificationDeliveryService } from '@api/services/notifications/workflow-notifications/workflow-notification-delivery.service';
import { WorkflowNotificationQueueService } from '@api/services/notifications/workflow-notifications/workflow-notification-queue.service';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { NOTIFICATION_DELIVERY_QUEUE } from '@genfeedai/contracts/queue';
import { ConfigModule } from '@libs/config/config.module';
import { ConfigService } from '@libs/config/config.service';
import { LoggerModule } from '@libs/logger/logger.module';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpModule } from '@nestjs/axios';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

@Module({
  controllers: [EmailPerformanceController],
  exports: [
    ActivityRecordingModule,
    SystemEmailEligibilityService,
    EmailPerformanceService,
    EmailPerformanceReportService,
    PushDeliveryService,
    NotificationInboxService,
    LifecycleEmailDeliveryService,
    NotificationPreferenceService,
    NotificationsService,
    PushDevicesService,
    SocialReplyNotificationService,
    WorkflowNotificationDeliveryService,
    WorkflowNotificationQueueService,
    AgentWakeDeliveryService,
    AgentWakeTargetsService,
  ],
  imports: [
    HttpModule.register({ timeout: DEFAULT_HTTP_TIMEOUT_MS }),
    ActivityRecordingModule,
    AgentReportDeliveryModule,
    ConfigModule,
    EmailMediaModule,
    LoggerModule,
    PrismaModule,
    BullModule.registerQueue({
      defaultJobOptions: {
        removeOnComplete: 500,
        removeOnFail: 200,
      },
      name: NOTIFICATION_DELIVERY_QUEUE,
    }),
  ],
  providers: [
    AgentWakeDeliveryService,
    AgentWakeTargetsService,
    CredentialCryptoService,
    EmailPerformanceService,
    NewsletterProviderEventsService,
    EmailPerformanceReportService,
    SystemEmailEligibilityService,
    NotificationInboxService,
    NotificationsService,
    PushDevicesService,
    PushDeliveryService,
    LifecycleEmailDeliveryService,
    NotificationPreferenceService,
    SocialReplyNotificationService,
    WorkflowNotificationDeliveryService,
    WorkflowNotificationQueueService,
    {
      provide: SERVER_TOKENS.config,
      useExisting: ConfigService,
    },
    {
      provide: SERVER_TOKENS.logger,
      useExisting: LoggerService,
    },
    {
      provide: SERVER_TOKENS.prisma,
      useExisting: PrismaService,
    },
  ],
})
export class NotificationsModule {}
