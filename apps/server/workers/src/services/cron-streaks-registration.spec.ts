import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { CronStreaksService } from '@workers/crons/streaks/cron.streaks.service';

describe('Streak maintenance registration', () => {
  it('boots a complete workflow with only evaluation and state changes for each record', () => {
    const executors = new Set<string>();
    const engine = {
      useActionAdmission: vi.fn(),
      getRegisteredActionIds: () => [...executors],
      registerExecutor: (id: string) => executors.add(id),
    };
    const runner = new SystemWorkflowRunnerService(
      {} as never,
      { get: () => engine } as never,
    );
    runner.onModuleInit();
    new CronStreaksService({} as never, runner, {} as never).onModuleInit();
    runner.onApplicationBootstrap();

    const record = runner.getWorkflow('streak.record.process');
    const actions = [
      'streak.record.evaluate',
      'streak.record.apply-freeze',
      'streak.record.break',
    ];
    expect(
      record?.definition.nodes.flatMap(
        (node) => node.data.config.actionId ?? [],
      ),
    ).toEqual(actions);
    expect(
      new Set([...executors].filter((id) => id.startsWith('streak.record.'))),
    ).toEqual(new Set(actions));
  });
});
