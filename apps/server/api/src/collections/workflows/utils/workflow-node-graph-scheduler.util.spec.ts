import { scheduleGraphNodes } from '@api/collections/workflows/utils/workflow-node-graph-scheduler.util';
import { describe, expect, it } from 'vitest';

const tick = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
};

describe('scheduleGraphNodes', () => {
  it('runs independent nodes in parallel up to the limit', async () => {
    let active = 0;
    let peak = 0;
    await scheduleGraphNodes<string>({
      areDependenciesReady: () => true,
      execute: async () => {
        active += 1;
        peak = Math.max(peak, active);
        await tick();
        active -= 1;
        return { kind: 'continue' };
      },
      isBarrier: () => false,
      isSettled: () => false,
      maxParallel: 2,
      pending: ['a', 'b', 'c', 'd'],
    });
    expect(peak).toBe(2);
  });

  it('runs a barrier node alone', async () => {
    const events: string[] = [];
    await scheduleGraphNodes<string>({
      areDependenciesReady: () => true,
      execute: async (id) => {
        events.push(`start:${id}`);
        await tick();
        events.push(`end:${id}`);
        return { kind: 'continue' };
      },
      isBarrier: (id) => id === 'gate',
      isSettled: () => false,
      maxParallel: 4,
      pending: ['a', 'gate', 'b'],
    });
    const start = events.indexOf('start:gate');
    const end = events.indexOf('end:gate');
    expect(end).toBe(start + 1);
    expect(events.indexOf('end:a')).toBeLessThan(start);
  });

  it('stops scheduling after a return step and hands back its result', async () => {
    const ran: string[] = [];
    const { earlyReturnResult } = await scheduleGraphNodes<string>({
      areDependenciesReady: () => true,
      execute: async (id) => {
        ran.push(id);
        return id === 'a'
          ? { kind: 'return', result: 'done' }
          : { kind: 'continue' };
      },
      isBarrier: () => false,
      isSettled: () => false,
      maxParallel: 1,
      pending: ['a', 'b'],
    });
    expect(earlyReturnResult).toBe('done');
    expect(ran).toEqual(['a']);
  });

  it('leaves nodes with unmet dependencies pending', async () => {
    const pending = ['a', 'b'];
    await scheduleGraphNodes<string>({
      areDependenciesReady: (id) => id === 'a',
      execute: async () => ({ kind: 'continue' }),
      isBarrier: () => false,
      isSettled: () => false,
      maxParallel: 4,
      pending,
    });
    expect(pending).toEqual(['b']);
  });

  it('stops launching new nodes and drains in-flight tasks before rethrowing a rejection', async () => {
    let releaseB!: () => void;
    const bGate = new Promise<void>((resolve) => {
      releaseB = resolve;
    });
    const started: string[] = [];
    let bFinished = false;
    let schedulerSettled = false;

    const runPromise = scheduleGraphNodes<string>({
      areDependenciesReady: () => true,
      execute: async (id) => {
        started.push(id);
        if (id === 'a') {
          await Promise.resolve();
          throw new Error('node a crashed');
        }
        if (id === 'b') {
          await bGate;
          bFinished = true;
        }
        return { kind: 'continue' };
      },
      isBarrier: () => false,
      isSettled: () => false,
      maxParallel: 2,
      pending: ['a', 'b', 'c'],
    });
    const observed = runPromise.then(
      () => {
        schedulerSettled = true;
      },
      () => {
        schedulerSettled = true;
      },
    );

    for (let i = 0; i < 20; i += 1) {
      await Promise.resolve();
    }
    expect(started).toEqual(['a', 'b']);
    expect(schedulerSettled).toBe(false);
    expect(bFinished).toBe(false);

    releaseB();
    await observed;
    expect(bFinished).toBe(true);
    expect(started).toEqual(['a', 'b']);
    await expect(runPromise).rejects.toThrow('node a crashed');
  });
});
