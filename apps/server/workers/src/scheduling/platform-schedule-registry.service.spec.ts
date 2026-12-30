import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  PLATFORM_SCHEDULE_QUEUE,
  PUBLISH_SWEEP_QUEUE,
} from '@genfeedai/contracts/queue';
import { createMockLogger } from '@libs/logger/logger.mock';
import { PlatformScheduleRegistryService } from '@workers/scheduling/platform-schedule-registry.service';
import {
  isPublishSweepTask,
  PLATFORM_SCHEDULE_CATALOG,
  type PlatformScheduledTaskName,
  platformSchedulerId,
} from '@workers/scheduling/platform-schedules.constants';
import { describe, expect, it } from 'vitest';

/** A BullMQ queue that keeps its schedulers. */
function createSchedulerQueue(...keys: string[]) {
  const schedulers = new Map<string, Row>(keys.map((key) => [key, { key }]));
  return {
    getJobSchedulers: async () => [...schedulers.values()],
    removeJobScheduler: async (key: string) => schedulers.delete(key),
    schedulers,
    upsertJobScheduler: async (key: string, repeat: Row, template: Row) => {
      schedulers.set(key, { key, ...repeat, name: template.name });
    },
  };
}

/** The registry with its two queues. */
function createWorld({
  publishSweeps = [] as string[],
  systemSweeps = [] as string[],
} = {}) {
  const system = createSchedulerQueue(...systemSweeps);
  const publish = createSchedulerQueue(...publishSweeps);
  const world = { areSchedulersEnabled: true };
  const service = new PlatformScheduleRegistryService(
    system as never,
    publish as never,
    {
      get isDevSchedulersEnabled() {
        return world.areSchedulersEnabled;
      },
    } as never,
    createMockLogger(),
  );
  return Object.assign(world, { publish, service, system });
}

describe('PlatformScheduleRegistryService', () => {
  it('registers every task once, publishing sweeps on their own queue', async () => {
    const world = createWorld();

    await world.service.reconcile();
    await world.service.reconcile();

    const tasks = Object.entries(PLATFORM_SCHEDULE_CATALOG);
    const expected = (isPublishing: boolean) =>
      tasks
        .filter(([name]) => isPublishSweepTask(name) === isPublishing)
        .map(([name, { pattern }]) => ({
          key: platformSchedulerId(name as PlatformScheduledTaskName),
          name,
          pattern,
          tz: 'UTC',
        }));
    expect(expected(true)).toHaveLength(4);
    expect([...world.publish.schedulers.values()]).toEqual(expected(true));
    expect([...world.system.schedulers.values()]).toEqual(expected(false));
  });

  it('removes retired and moved schedulers, never one of somebody else', async () => {
    const world = createWorld({
      publishSweeps: ['platform:posts-publish'],
      systemSweeps: [
        'posts-publish-sweep',
        'platform:removed-task',
        'external:scheduler',
        // A previous version kept the publishing sweeps on this queue.
        'platform:posts-publish',
        'platform:crun-task-reconcile',
      ],
    });

    await world.service.reconcile();

    const kept = [...world.system.schedulers.keys()];
    expect(kept).toContain('external:scheduler');
    expect(kept).toContain('platform:crun-task-reconcile');
    for (const gone of [
      'posts-publish-sweep',
      'platform:removed-task',
      'platform:posts-publish',
    ])
      expect(kept).not.toContain(gone);
    expect([...world.publish.schedulers.keys()]).toContain(
      'platform:posts-publish',
    );
  });

  it('touches nothing when local schedulers are off', async () => {
    const world = createWorld();
    world.areSchedulersEnabled = false;

    await world.service.onApplicationBootstrap();

    expect(world.system.schedulers.size).toBe(0);
    expect(world.publish.schedulers.size).toBe(0);
  });

  it('keeps the queue names other processes read', () => {
    expect([PLATFORM_SCHEDULE_QUEUE, PUBLISH_SWEEP_QUEUE]).toEqual([
      'system-sweeps',
      'publish-sweeps',
    ]);
  });
});
