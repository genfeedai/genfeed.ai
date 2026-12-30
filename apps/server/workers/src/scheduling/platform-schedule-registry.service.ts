import {
  PLATFORM_SCHEDULE_QUEUE,
  PUBLISH_SWEEP_QUEUE,
} from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@workers/config/config.service';
import {
  isPublishSweepTask,
  PLATFORM_SCHEDULE_CATALOG,
  type PlatformSchedule,
  type PlatformScheduledTaskName,
  platformSchedulerId,
  RETIRED_SYSTEM_SWEEP_SCHEDULER_IDS,
} from '@workers/scheduling/platform-schedules.constants';
import { Queue } from 'bullmq';

@Injectable()
export class PlatformScheduleRegistryService implements OnApplicationBootstrap {
  private readonly context = PlatformScheduleRegistryService.name;

  constructor(
    @InjectQueue(PLATFORM_SCHEDULE_QUEUE)
    private readonly queue: Queue,
    @InjectQueue(PUBLISH_SWEEP_QUEUE)
    private readonly publishSweepQueue: Queue,
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.configService.isDevSchedulersEnabled) {
      this.logger.log(
        'Platform schedules disabled for local development (set GF_DEV_ENABLE_SCHEDULERS=true to enable)',
        this.context,
      );
      return;
    }

    await this.reconcile();
  }

  async reconcile(): Promise<void> {
    const systemSweepIds = new Set<string>();
    const publishSweepIds = new Set<string>();
    const entries = Object.entries(PLATFORM_SCHEDULE_CATALOG) as Array<
      [PlatformScheduledTaskName, PlatformSchedule]
    >;

    for (const [taskName, schedule] of entries) {
      const schedulerId = platformSchedulerId(taskName);
      const isPublishSweep = isPublishSweepTask(taskName);
      (isPublishSweep ? publishSweepIds : systemSweepIds).add(schedulerId);

      await (isPublishSweep
        ? this.publishSweepQueue
        : this.queue
      ).upsertJobScheduler(
        schedulerId,
        { pattern: schedule.pattern, tz: schedule.timezone },
        {
          name: taskName,
          opts: {
            attempts: 1,
            removeOnComplete: 20,
            removeOnFail: 50,
          },
        },
      );
    }

    // Each queue keeps only its own schedulers, so the publishing sweeps a
    // previous version registered on `system-sweeps` are removed here.
    await this.removeUndesiredSchedulers(this.queue, systemSweepIds);
    await this.removeUndesiredSchedulers(
      this.publishSweepQueue,
      publishSweepIds,
    );

    this.logger.log(
      `Reconciled ${systemSweepIds.size + publishSweepIds.size} platform schedules`,
      this.context,
    );
  }

  private async removeUndesiredSchedulers(
    queue: Queue,
    desiredSchedulerIds: ReadonlySet<string>,
  ): Promise<void> {
    const currentSchedulers = await queue.getJobSchedulers(0, -1, true);
    for (const scheduler of currentSchedulers) {
      if (
        !scheduler.key ||
        desiredSchedulerIds.has(scheduler.key) ||
        (!scheduler.key.startsWith('platform:') &&
          !RETIRED_SYSTEM_SWEEP_SCHEDULER_IDS.has(scheduler.key))
      ) {
        continue;
      }

      await queue.removeJobScheduler(scheduler.key);
      this.logger.log(
        `Removed retired platform scheduler ${scheduler.key}`,
        this.context,
      );
    }
  }
}
