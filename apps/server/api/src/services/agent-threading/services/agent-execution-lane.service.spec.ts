import { AgentExecutionLaneService } from '@api/services/agent-threading/services/agent-execution-lane.service';

describe('AgentExecutionLaneService', () => {
  it('serializes work submitted to the same lane', async () => {
    const service = new AgentExecutionLaneService({} as never);
    const order: string[] = [];
    let notifyFirstTaskStarted!: () => void;
    let releaseFirstTask!: () => void;
    const firstTaskStarted = new Promise<void>((resolve) => {
      notifyFirstTaskStarted = resolve;
    });

    const firstTask = service.runExclusive('thread-1', async () => {
      order.push('first:start');
      notifyFirstTaskStarted();
      await new Promise<void>((resolve) => {
        releaseFirstTask = resolve;
      });
      order.push('first:end');
      return 'first-result';
    });

    const secondTask = service.runExclusive('thread-1', async () => {
      order.push('second:start');
      return 'second-result';
    });

    await firstTaskStarted;
    expect(order).toEqual(['first:start']);

    releaseFirstTask();

    await expect(firstTask).resolves.toBe('first-result');
    await expect(secondTask).resolves.toBe('second-result');
    expect(order).toEqual(['first:start', 'first:end', 'second:start']);
  });

  it('allows different lanes to run independently', async () => {
    const service = new AgentExecutionLaneService({} as never);
    const order: string[] = [];

    await Promise.all([
      service.runExclusive('thread-1', async () => {
        order.push('lane-1');
      }),
      service.runExclusive('thread-2', async () => {
        order.push('lane-2');
      }),
    ]);

    expect(order.sort()).toEqual(['lane-1', 'lane-2']);
  });

  it('holds the thread for a cloud turn once its lane is free', async () => {
    const order: string[] = [];
    const turn = {
      organizationId: 'org-1',
      threadId: 'thread-1',
      turnId: 'run-1',
    };
    const runHosted = async (held: unknown, task: () => Promise<unknown>) => {
      expect(held).toEqual(turn);
      order.push('held');
      return task();
    };
    const service = new AgentExecutionLaneService({ runHosted } as never);

    const first = service.runExclusive('thread-1', async () => {
      await Promise.resolve();
      order.push('first');
    });
    const hosted = service.runHostedTurn(turn, async () => {
      order.push('hosted');
      return 'result';
    });

    await expect(hosted).resolves.toBe('result');
    await first;
    expect(order).toEqual(['first', 'held', 'hosted']);
  });
});
