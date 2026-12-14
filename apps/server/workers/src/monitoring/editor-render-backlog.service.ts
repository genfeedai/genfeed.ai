import {
  CloudWatchClient,
  PutMetricDataCommand,
} from '@aws-sdk/client-cloudwatch';
import { FILE_QUEUE_NAMES } from '@genfeedai/contracts/queue';
import { RedisService } from '@libs/redis/redis.service';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@workers/config/config.service';
import { Queue } from 'bullmq';

/**
 * Reports how many editor renders are queued or running, every minute and at
 * zero too. The hosted render service starts and stops on this number
 * (infra/tofu/hosted-saas/editor-render.tf), so a running render has to count:
 * without it the service would stop under its last job.
 */
@Injectable()
export class EditorRenderBacklogService implements OnModuleDestroy {
  private readonly cloudWatch: CloudWatchClient;
  private queue: Queue | undefined;

  constructor(
    private readonly configService: ConfigService,
    private readonly redisService: RedisService,
  ) {
    this.cloudWatch = new CloudWatchClient({
      region: String(this.configService.get('AWS_REGION') || 'us-west-1'),
    });
  }

  async publishBacklog(): Promise<void> {
    if (!this.configService.isProduction) {
      return;
    }

    const redis = this.redisService.getPublisher();
    if (!redis) {
      throw new Error('Editor render backlog needs Redis');
    }

    this.queue ??= new Queue(FILE_QUEUE_NAMES.EDITOR_RENDER, {
      connection: redis,
    });
    const backlog = await this.queue.getJobCountByTypes(
      'waiting',
      'prioritized',
      'delayed',
      'active',
    );

    await this.cloudWatch.send(
      new PutMetricDataCommand({
        MetricData: [
          {
            Dimensions: [{ Name: 'Service', Value: 'workers' }],
            MetricName: 'EditorRenderBacklog',
            StorageResolution: 60,
            Unit: 'Count',
            Value: backlog,
          },
        ],
        Namespace: 'Genfeed/Queues',
      }),
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue?.close();
    this.cloudWatch.destroy();
  }
}
