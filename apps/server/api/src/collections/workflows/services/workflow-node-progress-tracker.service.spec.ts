import { WorkflowExecutionProgressService } from '@api/collections/workflows/services/workflow-execution-progress.service';
import { WorkflowNodeProgressTrackerService } from '@api/collections/workflows/services/workflow-node-progress-tracker.service';
import { createExecutableActionNode } from '@genfeedai/workflows/engine';

describe('WorkflowNodeProgressTrackerService', () => {
  it('names who ran the workflow in its live events, not who made it', async () => {
    const audiences: unknown[] = [];
    const progress = new WorkflowExecutionProgressService(
      {} as never,
      {} as never,
      {
        emit: async (_path: string, _data: unknown, audience: unknown) => {
          audiences.push(audience);
        },
      } as never,
    );
    vi.spyOn(progress, 'trackNodeProgress').mockResolvedValue(undefined);
    const tracker = new WorkflowNodeProgressTrackerService(progress);
    const node = createExecutableActionNode({
      actionId: 'publish',
      id: 'node-1',
      label: 'Publish',
    });
    const input = {
      completedNodes: new Set<string>(),
      executionId: 'execution-1',
      node,
      nodeId: node.id,
      nodeResult: { creditsUsed: 0 },
      options: { workflowLabel: 'Shared' },
      skippedNodes: new Set<string>(),
      startedAt: new Date(),
      triggerEvent: { userId: 'runner' },
      workflow: {
        brandId: 'brand-1',
        id: 'workflow-1',
        organizationId: 'org-1',
        userId: 'maker',
      },
    } as never;

    await tracker.trackNodeStarted(input);
    await tracker.trackNodeCompleted(input);
    await tracker.trackNodeFailed(input);

    expect(audiences).toEqual(
      Array(3).fill({
        brandId: 'brand-1',
        organizationId: 'org-1',
        startedBy: 'runner',
      }),
    );
  });
});
