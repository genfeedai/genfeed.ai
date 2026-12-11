import { VideoGenerationPollSchedulerService } from '@api/queues/video-provider-poll/video-generation-poll-scheduler.service';
import { VideoProviderPollQueueService } from '@api/queues/video-provider-poll/video-provider-poll-queue.service';
/**
 * Queues Module
 *
 * BullMQ queue registration and queue service providers for the API process.
 * Processor classes have been moved to the Workers service (issue #84) --
 * this module only registers queues and queue services so the API can
 * enqueue jobs without consuming them.
 */

import { ScheduledPostWorkflowQueueService } from '@api/collections/posts/services/scheduled-post-workflow-queue.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { OrganizationModuleAccessModule } from '@api/common/organization-modules/organization-module-access.module';
import { SERVER_TOKENS } from '@api/index';
import { QueueService } from '@api/queues/core/queue.service';
import { QueueDiagnosticsController } from '@api/queues/core/queue-diagnostics.controller';
import { HeygenPollQueueService } from '@api/queues/heygen-poll/heygen-poll-queue.service';
import { HiggsFieldPollQueueService } from '@api/queues/higgsfield-poll/higgsfield-poll-queue.service';
import { ReplicatePollQueueService } from '@api/queues/replicate-poll/replicate-poll-queue.service';
import { VoyagerPollQueueService } from '@api/queues/voyager-poll/voyager-poll-queue.service';
import { WorkspaceTaskWorkflowQueueService } from '@api/services/task-orchestration/workspace-task-workflow-queue.service';
import {
  AGENT_TURN_QUEUE,
  DEFAULT_QUEUE,
  HEYGEN_POLL_QUEUE,
  HIGGSFIELD_POLL_QUEUE,
  PLATFORM_SYSTEM_WORKFLOW_QUEUE,
  REPLICATE_POLL_QUEUE,
  SCHEDULED_PUBLISH_QUEUE,
  VIDEO_PROVIDER_POLL_QUEUE,
  VOYAGER_POLL_QUEUE,
  WORKFLOW_BACKGROUND_QUEUE,
  WORKFLOW_EXECUTION_QUEUE,
} from '@genfeedai/contracts/queue';
import { ConfigModule } from '@libs/config/config.module';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import {
  buildBullMQConnection,
  parseRedisConnectionForWorkload,
  RedisWorkload,
} from '@libs/redis/redis-connection.utils';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

@Module({
  exports: [
    HeygenPollQueueService,
    HiggsFieldPollQueueService,
    VoyagerPollQueueService,
    VideoProviderPollQueueService,
    VideoGenerationPollSchedulerService,
    ReplicatePollQueueService,
    ScheduledPostWorkflowQueueService,
    QueueService,
    WorkspaceTaskWorkflowQueueService,
    WorkflowExecutionQueueService,
  ],
  imports: [
    OrganizationModuleAccessModule,
    BullModule.forRootAsync({
      // Workers also import this root; all roots must defer consumer discovery
      // until the worker entrypoint has completed application initialization.
      extraOptions: { manualRegistration: true },
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const config = parseRedisConnectionForWorkload(
          configService,
          RedisWorkload.QUEUE,
        );
        return { connection: buildBullMQConnection(config) };
      },
    }),
    BullModule.registerQueue(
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
          attempts: 1,
          removeOnComplete: 100,
          removeOnFail: 50,
        },
        name: WORKFLOW_EXECUTION_QUEUE,
      },
      {
        defaultJobOptions: {
          attempts: 3,
          backoff: { delay: 5000, type: 'exponential' },
          removeOnComplete: 100,
          removeOnFail: 50,
        },
        name: PLATFORM_SYSTEM_WORKFLOW_QUEUE,
      },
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
    ),
  ],
  controllers: [QueueDiagnosticsController],
  providers: [
    QueueService,
    WorkspaceTaskWorkflowQueueService,
    HeygenPollQueueService,
    HiggsFieldPollQueueService,
    VoyagerPollQueueService,
    VideoProviderPollQueueService,
    VideoGenerationPollSchedulerService,
    ReplicatePollQueueService,
    ScheduledPostWorkflowQueueService,
    WorkflowExecutionQueueService,
    {
      provide: SERVER_TOKENS.logger,
      useExisting: LoggerService,
    },
  ],
})
export class QueuesModule {}
