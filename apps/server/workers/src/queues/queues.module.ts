import { VideoProviderPollQueueService } from '@api/queues/video-provider-poll/video-provider-poll-queue.service';
import { CONTEXT_EMBEDDING_QUEUE } from '@genfeedai/contracts/queue';
/**
 * Workers Queues Module
 *
 * Registers all BullMQ queues consumed by workers (both cron-triggered
 * and processor-consumed). Queue job options mirror the API-side
 * registrations to ensure consistent retry/backoff behaviour.
 */

import { SERVER_TOKENS } from '@api/index';
import { QueueService } from '@api/queues/core/queue.service';
import { HeygenPollQueueService } from '@api/queues/heygen-poll/heygen-poll-queue.service';
import { HiggsFieldPollQueueService } from '@api/queues/higgsfield-poll/higgsfield-poll-queue.service';
import { ReplicatePollQueueService } from '@api/queues/replicate-poll/replicate-poll-queue.service';
import { VoyagerPollQueueService } from '@api/queues/voyager-poll/voyager-poll-queue.service';
import {
  ACCOUNT_GENERATION_QUEUE,
  AGENT_TURN_QUEUE,
  BRAND_RELOCATION_QUEUE,
  BRAND_VISION_QUEUE,
  CREDIT_DEDUCTION_QUEUE,
  DEFAULT_QUEUE,
  EVENT_PURCHASE_QUEUE,
  HEYGEN_POLL_QUEUE,
  HIGGSFIELD_POLL_QUEUE,
  IMAGE_GENERATION_QUEUE,
  MEDIA_MODERATION_QUEUE,
  MEDIA_PERCEPTION_QUEUE,
  NOTIFICATION_DELIVERY_QUEUE,
  PLATFORM_SYSTEM_WORKFLOW_QUEUE,
  REPLICATE_POLL_QUEUE,
  REPLICATE_WEBHOOK_QUEUE,
  SCHEDULED_PUBLISH_QUEUE,
  TURBO_REWRITE_QUEUE,
  VIDEO_COMPLETION_QUEUE,
  VIDEO_PROVIDER_POLL_QUEUE,
  VOYAGER_POLL_QUEUE,
  WEBHOOK_CLIENT_QUEUE,
  WORKFLOW_BACKGROUND_QUEUE,
  WORKFLOW_EXECUTION_QUEUE,
} from '@genfeedai/contracts/queue';
import { LoggerModule } from '@libs/logger/logger.module';
import { LoggerService } from '@libs/logger/logger.service';
import {
  createSharedBullMQProducerConnection,
  parseRedisConnectionForWorkload,
  RedisWorkload,
  resolveBullMQWorkerConnectionProfile,
  type SharedBullMQProducerConnection,
} from '@libs/redis/redis-connection.utils';
import { BullModule } from '@nestjs/bullmq';
import { Module, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigModule } from '@workers/config/config.module';
import { ConfigService } from '@workers/config/config.service';

const WORKERS_BULLMQ_SHARED_CONNECTION = Symbol(
  'WORKERS_BULLMQ_SHARED_CONNECTION',
);

interface ManagedBullMQSharedConnection
  extends SharedBullMQProducerConnection,
    OnApplicationShutdown {}

@Module({
  exports: [
    QueueService,
    HeygenPollQueueService,
    HiggsFieldPollQueueService,
    VoyagerPollQueueService,
    VideoProviderPollQueueService,
    ReplicatePollQueueService,
  ],
  imports: [
    LoggerModule,
    BullModule.forRootAsync({
      extraOptions: { manualRegistration: true },
      extraProviders: [
        {
          inject: [ConfigService],
          provide: WORKERS_BULLMQ_SHARED_CONNECTION,
          useFactory: (
            configService: ConfigService,
          ): ManagedBullMQSharedConnection => {
            const config = parseRedisConnectionForWorkload(
              configService,
              RedisWorkload.QUEUE,
            );
            const profile = resolveBullMQWorkerConnectionProfile(configService);
            const shared = createSharedBullMQProducerConnection(
              config,
              profile,
            );
            return {
              client: shared.client,
              close: () => shared.close(),
              onApplicationShutdown: () => shared.close(),
            };
          },
        },
      ],
      imports: [ConfigModule],
      inject: [WORKERS_BULLMQ_SHARED_CONNECTION],
      useFactory: (shared: ManagedBullMQSharedConnection) => ({
        connection: shared.client,
      }),
    }),
    BullModule.registerQueue(
      {
        name: CONTEXT_EMBEDDING_QUEUE,
        defaultJobOptions: {
          attempts: 1,
          removeOnComplete: true,
          removeOnFail: true,
        },
      },
      {
        defaultJobOptions: {
          attempts: 3,
          backoff: { delay: 2000, type: 'exponential' },
          removeOnComplete: { age: 86_400, count: 1000 },
          removeOnFail: { age: 604_800, count: 1000 },
        },
        name: BRAND_RELOCATION_QUEUE,
      },
      { name: EVENT_PURCHASE_QUEUE },
      {
        name: ACCOUNT_GENERATION_QUEUE,
        defaultJobOptions: {
          attempts: 1,
          removeOnComplete: 100,
          removeOnFail: 100,
        },
      },
      {
        defaultJobOptions: {
          removeOnComplete: 500,
          removeOnFail: 200,
        },
        name: NOTIFICATION_DELIVERY_QUEUE,
      },
      {
        defaultJobOptions: {
          attempts: 3,
          backoff: { delay: 2000, type: 'exponential' },
          removeOnComplete: 100,
          removeOnFail: 50,
        },
        name: DEFAULT_QUEUE,
      },
      {
        defaultJobOptions: {
          attempts: 3,
          backoff: { delay: 5000, type: 'exponential' },
          removeOnComplete: 100,
          removeOnFail: 50,
        },
        name: WORKFLOW_EXECUTION_QUEUE,
      },
      // Platform-cron sweep dispatches only — split from WORKFLOW_EXECUTION_QUEUE
      // in #5162 so a sweep burst can never occupy the concurrency/rate-limit
      // budget an interactive agent turn depends on.
      {
        defaultJobOptions: {
          attempts: 3,
          backoff: { delay: 5000, type: 'exponential' },
          removeOnComplete: 100,
          removeOnFail: 50,
        },
        name: PLATFORM_SYSTEM_WORKFLOW_QUEUE,
      },
      // Every dispatchClass: BACKGROUND system-workflow producer that isn't
      // one of the three platform-cron sweep templates above — worker crons,
      // batch generation, the clip factory, other workflow.for-each fan-out,
      // and every other producer split off WORKFLOW_EXECUTION_QUEUE in #5271
      // so none of them can compete with an interactive agent turn either.
      {
        defaultJobOptions: {
          attempts: 3,
          backoff: { delay: 5000, type: 'exponential' },
          removeOnComplete: 100,
          removeOnFail: 50,
        },
        name: WORKFLOW_BACKGROUND_QUEUE,
      },
      // Live agent-conversation turns only (#5622): nothing else produces to
      // this queue, so no other producer can backlog a turn a user is waiting on.
      {
        defaultJobOptions: {
          attempts: 1,
          removeOnComplete: 100,
          removeOnFail: 50,
        },
        name: AGENT_TURN_QUEUE,
      },
      // Scheduled-post sweep publishes only (#5890): split from
      // WORKFLOW_BACKGROUND_QUEUE so its shared 60/min limiter cannot delay a due post.
      {
        defaultJobOptions: {
          attempts: 3,
          backoff: { delay: 5000, type: 'exponential' },
          removeOnComplete: 100,
          removeOnFail: 50,
        },
        name: SCHEDULED_PUBLISH_QUEUE,
      },
      {
        defaultJobOptions: {
          attempts: 3,
          backoff: { delay: 2000, type: 'exponential' },
          removeOnComplete: 100,
          removeOnFail: 200,
        },
        name: CREDIT_DEDUCTION_QUEUE,
      },
      {
        defaultJobOptions: {
          attempts: 5,
          backoff: { delay: 3000, type: 'exponential' },
          removeOnComplete: 100,
          removeOnFail: 200,
        },
        name: WEBHOOK_CLIENT_QUEUE,
      },
      // Note: collections/workflows WorkflowExecutionProcessor also listens on
      // 'workflow-execution' — both processors share the same queue (registered above).
      {
        defaultJobOptions: {
          attempts: 2,
          backoff: { delay: 5000, type: 'exponential' },
          removeOnComplete: 100,
          removeOnFail: 50,
        },
        name: HEYGEN_POLL_QUEUE,
      },
      {
        defaultJobOptions: {
          attempts: 2,
          backoff: { delay: 5000, type: 'exponential' },
          removeOnComplete: 100,
          removeOnFail: 50,
        },
        name: REPLICATE_POLL_QUEUE,
      },
      {
        defaultJobOptions: {
          attempts: 5,
          backoff: { delay: 3000, type: 'exponential' },
          removeOnComplete: { age: 86_400, count: 1000 },
          removeOnFail: { age: 604_800, count: 2000 },
        },
        name: REPLICATE_WEBHOOK_QUEUE,
      },
      {
        defaultJobOptions: {
          attempts: 2,
          backoff: { delay: 5000, type: 'exponential' },
          removeOnComplete: 100,
          removeOnFail: 50,
        },
        name: HIGGSFIELD_POLL_QUEUE,
      },
      {
        defaultJobOptions: {
          attempts: 2,
          backoff: { delay: 5000, type: 'exponential' },
          removeOnComplete: 100,
          removeOnFail: 50,
        },
        name: VOYAGER_POLL_QUEUE,
      },
      { name: VIDEO_PROVIDER_POLL_QUEUE },
      {
        defaultJobOptions: {
          attempts: 1,
          removeOnComplete: { age: 86_400, count: 1000 },
          removeOnFail: { age: 604_800, count: 2000 },
        },
        name: IMAGE_GENERATION_QUEUE,
      },
      {
        defaultJobOptions: {
          attempts: 3,
          backoff: { delay: 60_000, type: 'exponential' },
          removeOnComplete: true,
          removeOnFail: { age: 30 * 60 },
        },
        name: MEDIA_PERCEPTION_QUEUE,
      },
      {
        defaultJobOptions: {
          attempts: 3,
          backoff: { delay: 60_000, type: 'exponential' },
          removeOnComplete: true,
          removeOnFail: { age: 30 * 60 },
        },
        name: MEDIA_MODERATION_QUEUE,
      },
      {
        // A reading is paid, so a job runs once and a failure leaves the checks unknown.
        defaultJobOptions: {
          attempts: 1,
          removeOnComplete: true,
          removeOnFail: { age: 60 * 60 },
        },
        name: BRAND_VISION_QUEUE,
      },
      {
        defaultJobOptions: {
          attempts: 2,
          backoff: { delay: 5000, type: 'exponential' },
          removeOnComplete: { age: 24 * 60 * 60 },
          removeOnFail: { age: 24 * 60 * 60 },
        },
        name: TURBO_REWRITE_QUEUE,
      },
      {
        defaultJobOptions: {
          attempts: 5,
          backoff: { delay: 2000, type: 'exponential' },
          removeOnComplete: { age: 60 * 60 },
          removeOnFail: { age: 7 * 24 * 60 * 60 },
        },
        name: VIDEO_COMPLETION_QUEUE,
      },
    ),
  ],
  providers: [
    QueueService,
    HeygenPollQueueService,
    HiggsFieldPollQueueService,
    VoyagerPollQueueService,
    VideoProviderPollQueueService,
    ReplicatePollQueueService,
    // Schedule 24h reply post-watch series after successful X publish.
    {
      provide: SERVER_TOKENS.logger,
      useExisting: LoggerService,
    },
  ],
})
export class WorkersQueuesModule {}
