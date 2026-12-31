import { WorkflowExecutionGraphService } from '@api/collections/workflows/services/workflow-execution-graph.service';
import { WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';
import {
  buildImageGenerationResolverRequest,
  createExecutableActionNode,
  type ExecutableEdge,
  type ExecutableNode,
  type NodeExecutionResult,
} from '@genfeedai/workflows/engine';
import { describe, expect, it } from 'vitest';

describe('WorkflowExecutionGraphService', () => {
  const service = new WorkflowExecutionGraphService();
  const target: ExecutableNode = {
    config: {},
    id: 'target',
    inputs: [],
    label: 'Target',
    type: 'genfeedAction',
  };

  it('delivers scalar workflow inputs stamped with the value handle to generation and review', () => {
    const inputs = service.gatherInputs(
      target,
      [
        {
          id: 'subject',
          source: 'photo',
          sourceHandle: 'value',
          target: target.id,
          targetHandle: 'image',
        },
        {
          id: 'text',
          source: 'motion',
          sourceHandle: 'value',
          target: target.id,
          targetHandle: 'caption',
        },
      ],
      new Map([
        ['photo', 'asset-1'],
        ['motion', 'Hold the pose'],
      ]),
      new Map(),
    );
    expect(Object.fromEntries(inputs)).toEqual({
      image: 'asset-1',
      caption: 'Hold the pose',
    });
  });

  it('sends the text of a prompt step to the image step wired to its prompt handle', () => {
    const { edges = [] } = WORKFLOW_TEMPLATES['founder-editorial-illustration'];
    const image = { ...target, id: 'ai-generate-founder-illustration' };

    const inputs = service.gatherInputs(
      image,
      edges,
      new Map([
        ['ai-prompt-constructor-founder-illustration', 'A lighthouse keeper'],
      ]),
      new Map(),
    );

    expect(
      buildImageGenerationResolverRequest(
        { ...image, config: { model: 'black-forest-labs/flux-3-image' } },
        inputs,
      ).params.prompt,
    ).toBe('A lighthouse keeper');
  });

  it('keeps a named handle closed when the output is empty or lacks it', () => {
    const edge: ExecutableEdge = {
      id: 'script-to-target',
      source: 'script',
      sourceHandle: 'prompt',
      target: target.id,
      targetHandle: 'prompt',
    };
    for (const output of [null, { text: 'other' }, ['a']])
      expect(
        service.gatherInputs(
          target,
          [edge],
          new Map<string, unknown>([['script', output]]),
          new Map(),
        ),
      ).toEqual(new Map());
  });

  it('routes a source handle into a differently named target handle', () => {
    const edges: ExecutableEdge[] = [
      {
        id: 'plan-to-items',
        source: 'plan',
        sourceHandle: 'hookItems',
        target: target.id,
        targetHandle: 'items',
      },
    ];

    expect(
      service.gatherInputs(
        target,
        edges,
        new Map([['plan', { hookItems: [{ index: 0 }], remainingItems: [] }]]),
        new Map(),
      ),
    ).toEqual(new Map([['items', [{ index: 0 }]]]));
  });

  it('does not route an inactive explicit source handle', () => {
    const edges: ExecutableEdge[] = [
      {
        id: 'work-failure-to-compensation',
        source: 'work',
        sourceHandle: 'failure',
        target: target.id,
        targetHandle: 'failure',
      },
    ];

    expect(
      service.gatherInputs(
        target,
        edges,
        new Map([['work', { result: 'completed' }]]),
        new Map(),
      ),
    ).toEqual(new Map());
  });

  it('delivers condition passthrough data only on the taken branch', () => {
    const evaluation = { shouldBreak: true, streakId: 's1' };
    const edge = (sourceHandle: 'true' | 'false'): ExecutableEdge => ({
      id: `should-break-${sourceHandle}`,
      source: 'should-break',
      sourceHandle,
      target: target.id,
      targetHandle: 'evaluation',
    });
    const cache = new Map([
      ['should-break', { data: evaluation, result: true, value: true }],
    ]);

    expect(
      service.gatherInputs(target, [edge('true')], cache, new Map()),
    ).toEqual(new Map([['evaluation', evaluation]]));
    expect(
      service.gatherInputs(target, [edge('false')], cache, new Map()),
    ).toEqual(new Map());
  });

  it.each([
    ['true', 'false'],
    ['false', 'true'],
  ])(
    'treats the skipped %s branch as resolved at a reachable join',
    (completedBranch, skippedBranch) => {
      const edges: ExecutableEdge[] = [
        {
          id: 'true-to-join',
          source: 'true',
          target: 'join',
          targetHandle: 'approved',
        },
        {
          id: 'false-to-join',
          source: 'false',
          target: 'join',
          targetHandle: 'approved',
        },
      ];
      const completed = new Set([completedBranch]);
      const skipped = new Set([skippedBranch]);

      expect(
        service.isNodeReachable('join', edges, completed, skipped, new Map()),
      ).toBe(true);
      expect(
        service.areDependenciesSatisfied(
          'join',
          edges,
          completed,
          new Map([[completedBranch, { approved: true }]]),
          skipped,
        ),
      ).toBe(true);
    },
  );

  it.each([null, 'prepare', 'infer', 'finalize'])(
    'only schedules a shared failure sink for an active failure (%s)',
    (failedNode) => {
      const sources = ['prepare', 'infer', 'finalize'];
      const edges: ExecutableEdge[] = sources.map((source) => ({
        id: `${source}-failure`,
        source,
        sourceHandle: 'failure',
        target: 'fail-turn',
        targetHandle: 'failure',
      }));
      const results = new Map<string, Pick<NodeExecutionResult, 'status'>>(
        sources.map((source) => [
          source,
          { status: source === failedNode ? 'failed' : 'completed' },
        ]),
      );
      expect(
        service.isNodeReachable(
          'fail-turn',
          edges,
          new Set(sources),
          new Set(),
          results,
        ),
      ).toBe(failedNode !== null);
    },
  );

  it('does not activate a success edge from a failed predecessor', () => {
    expect(
      service.isNodeReachable(
        'success',
        [{ id: 'success-edge', source: 'work', target: 'success' }],
        new Set(['work']),
        new Set(),
        new Map([['work', { status: 'failed' }]]),
      ),
    ).toBe(false);
  });

  it.each(['prepare', 'infer', 'finalize'])(
    'preserves the shared failure handler when %s fails',
    (failedNode) => {
      const sources = ['prepare', 'infer', 'finalize'];
      const edges: ExecutableEdge[] = [
        { id: 'prepare-infer', source: 'prepare', target: 'infer' },
        { id: 'infer-finalize', source: 'infer', target: 'finalize' },
        ...sources.map((source) => ({
          id: `${source}-failure`,
          source,
          sourceHandle: 'failure',
          target: 'fail-turn',
          targetHandle: 'failure',
        })),
      ];
      const completed = new Set(
        sources.slice(0, sources.indexOf(failedNode) + 1),
      );
      const skipped = new Set<string>();
      service.pruneSuccessPathsAfterFailure(
        failedNode,
        edges,
        skipped,
        completed,
      );
      expect(skipped).toEqual(
        new Set(sources.slice(sources.indexOf(failedNode) + 1)),
      );
      expect(
        service.isNodeReachable(
          'fail-turn',
          edges,
          completed,
          skipped,
          new Map([[failedNode, { status: 'failed' }]]),
        ),
      ).toBe(true);
    },
  );

  it('preserves ordinary successors of completed nodes', () => {
    expect(
      service.isNodeReachable(
        'next',
        [{ id: 'work-next', source: 'work', target: 'next' }],
        new Set(['work']),
        new Set(),
        new Map([['work', { status: 'completed' }]]),
      ),
    ).toBe(true);
  });

  it('selects failure and success edges exclusively', () => {
    const edges: ExecutableEdge[] = [
      {
        id: 'work-to-success',
        source: 'work',
        target: 'success',
      },
      {
        id: 'work-to-compensation',
        source: 'work',
        sourceHandle: 'failure',
        target: 'compensation',
        targetHandle: 'failure',
      },
    ];
    const completed = new Set(['work']);
    const successSkipped = new Set<string>();
    service.pruneFailurePathAfterSuccess(
      'work',
      edges,
      successSkipped,
      completed,
    );
    expect(successSkipped).toEqual(new Set(['compensation']));

    const failureSkipped = new Set<string>();
    service.pruneSuccessPathsAfterFailure(
      'work',
      edges,
      failureSkipped,
      completed,
    );
    expect(failureSkipped).toEqual(new Set(['success']));
  });

  it('preserves one finalizer targeted by both success and failure edges', () => {
    const edges: ExecutableEdge[] = [
      {
        id: 'work-success-to-finalizer',
        source: 'work',
        target: 'finalizer',
      },
      {
        id: 'work-failure-to-finalizer',
        source: 'work',
        sourceHandle: 'failure',
        target: 'finalizer',
        targetHandle: 'failure',
      },
    ];
    const completed = new Set(['work']);
    const successSkipped = new Set<string>();
    service.pruneFailurePathAfterSuccess(
      'work',
      edges,
      successSkipped,
      completed,
    );
    expect(successSkipped).toEqual(new Set());

    const failureSkipped = new Set<string>();
    service.pruneSuccessPathsAfterFailure(
      'work',
      edges,
      failureSkipped,
      completed,
    );
    expect(failureSkipped).toEqual(new Set());
  });
});

describe('WorkflowExecutionGraphService mixed data/control paths', () => {
  it.each([false, true])(
    'requires actual failed source despite successful begin state (%s)',
    (failed) => {
      const service = new WorkflowExecutionGraphService();
      const node = createExecutableActionNode({
        id: 'release',
        actionId: 'agent.autopilot.fail',
      });
      const edges: ExecutableEdge[] = [
        {
          id: 'state',
          source: 'begin',
          target: 'release',
          targetHandle: 'state',
        },
        {
          id: 'failure',
          source: 'dispatch',
          target: 'release',
          sourceHandle: 'failure',
          targetHandle: 'failure',
        },
      ];
      const results = new Map<string, Pick<NodeExecutionResult, 'status'>>([
        ['begin', { status: 'completed' }],
        ['dispatch', { status: failed ? 'failed' : 'completed' }],
      ]);
      expect(
        service.isNodeReachable(
          'release',
          edges,
          new Set(['begin', 'dispatch']),
          new Set(),
          results,
          node,
        ),
      ).toBe(failed);
      const inputs = service.gatherInputs(
        node,
        edges,
        new Map<string, unknown>([
          ['begin', { acquired: true }],
          [
            'dispatch',
            failed ? { failure: { error: 'boom' } } : { failure: 'data only' },
          ],
        ]),
        results,
      );
      expect(inputs.get('state')).toEqual({ acquired: true });
      expect(inputs.has('failure')).toBe(failed);
      const generic = { ...node, type: 'workflowInput', config: {} };
      expect(
        service.isNodeReachable(
          'release',
          edges,
          new Set(['begin', 'dispatch']),
          new Set(),
          results,
          generic,
        ),
      ).toBe(true);
    },
  );

  describe('buildNodeSummaries', () => {
    const service = new WorkflowExecutionGraphService();
    const buildResult = (
      statuses: Record<string, NodeExecutionResult['status']>,
    ) =>
      ({
        completedAt: new Date(),
        nodeResults: new Map(
          Object.entries(statuses).map(([nodeId, status]) => [
            nodeId,
            { nodeId, retryCount: 0, status } as NodeExecutionResult,
          ]),
        ),
        runId: 'run_1',
        startedAt: new Date(),
        status: 'completed',
        totalCreditsUsed: 0,
        workflowId: 'wf_1',
      }) as unknown as Parameters<typeof service.buildNodeSummaries>[0];

    it('reports every skipped node as SKIPPED, whatever skipped it', () => {
      const summaries = service.buildNodeSummaries(
        buildResult({ done: 'completed', skippedNode: 'skipped' }),
        [],
      );

      expect(
        Object.fromEntries(summaries.map((s) => [s.nodeId, s.status])),
      ).toEqual({ done: 'COMPLETED', skippedNode: 'SKIPPED' });
    });
  });
});
