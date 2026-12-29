import { WorkflowExecutionQueryDto } from '@api/collections/workflow-executions/dto/create-workflow-execution.dto';
import { buildLimitedCallerRunWhere } from '@api/collections/workflow-executions/services/limited-caller-runs.util';
import {
  buildCancellableExecutionWhere,
  buildCustomerExecutionWhere,
  buildReadableExecutionWhere,
  resolveCustomerExecutionWorkflowIds,
} from '@api/collections/workflow-executions/services/workflow-execution-query.util';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { BATCH_WORKFLOW_EXECUTION_ID } from '@api/collections/workflows/services/batch-workflow-execution.definition';
import { SYSTEM_WORKFLOW_PRINCIPAL_ID } from '@api/collections/workflows/system-workflow.contract';
import { EXCLUDE_SYSTEM_WORKFLOW } from '@api/collections/workflows/utils/workflow-list-where.util';
import { Prisma } from '@genfeedai/prisma';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';

const authored = {
  workflow: {
    organizationId: 'org-1',
    isDeleted: false,
    ...EXCLUDE_SYSTEM_WORKFLOW,
  },
};

const batch = {
  workflow: {
    organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
    isDeleted: false,
    systemWorkflowCanonicalId: BATCH_WORKFLOW_EXECUTION_ID,
  },
};

describe('customer execution visibility', () => {
  it('requires tenant ownership and a live customer workflow, canonical proactive run, or batch parent', () => {
    expect(buildCustomerExecutionWhere('org-1')).toEqual({
      organizationId: 'org-1',
      isDeleted: false,
      AND: [
        {
          OR: [
            authored,
            {
              canonicalId: 'agent.turn.execute',
              source: 'proactive',
              strategyId: { not: null },
              workflow: {
                organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
                isDeleted: false,
                systemWorkflowCanonicalId: 'agent.turn.execute',
              },
            },
            batch,
          ],
        },
      ],
    });
  });

  it('combines visibility, brand and strategy instead of overwriting an OR filter', () => {
    const where = buildCustomerExecutionWhere('org-1', {
      brandId: 'brand-1',
      strategyId: 'agent-1',
      workflowId: 'wf-1',
    });
    expect(where).toMatchObject({
      organizationId: 'org-1',
      isDeleted: false,
      workflowId: 'wf-1',
      AND: [
        { OR: [authored, expect.any(Object), batch] },
        {
          OR: [
            {
              workflow: {
                organizationId: 'org-1',
                isDeleted: false,
                brandId: 'brand-1',
              },
            },
            expect.objectContaining({
              result: { path: ['metadata', 'brandId'], equals: 'brand-1' },
              source: 'proactive',
            }),
            {
              ...batch,
              result: { path: ['metadata', 'brandId'], equals: 'brand-1' },
            },
          ],
        },
        { strategyId: 'agent-1' },
      ],
    });
  });
});

/**
 * Behavioral (#5398): builds a minimal in-memory evaluator for the exact
 * Prisma filter shapes `buildCustomerExecutionWhere` emits (`AND`/`OR`/`NOT`,
 * relation objects, `null` and `{ not }` scalar filters with SQL NULL
 * semantics, and JSON `{ path, equals }` filters against the execution
 * `result`) and checks whether representative rows would or would not be
 * selected — the structural tests above catch a shape
 * regression, these catch a visibility regression. Same pattern as
 * `daily-publishing.integration.spec.ts`'s file-local `matches()` fake —
 * this repo does not spin up a real Postgres for a where-clause unit test.
 */
type FakeWorkflow = {
  organizationId: string;
  isDeleted: boolean;
  brandId?: string | null;
  systemWorkflowCanonicalId?: string;
  systemWorkflowKind?: string;
};
type FakeExecution = {
  id?: string;
  organizationId: string;
  isDeleted: boolean;
  userId?: string | null;
  dispatchClass?: string | null;
  threadId?: string | null;
  workflowId?: string;
  status?: string;
  trigger?: string;
  canonicalId?: string;
  source?: string;
  strategyId?: string | null;
  result?: Record<string, unknown>;
  workflow: FakeWorkflow;
};

function resolveJsonPath(value: unknown, path: string[]): unknown {
  return path.reduce<unknown>((acc, segment) => {
    if (acc !== null && typeof acc === 'object' && segment in acc) {
      return (acc as Record<string, unknown>)[segment];
    }
    return undefined;
  }, value);
}

function isJsonPathFilter(
  value: unknown,
): value is { path: string[]; equals: unknown } {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    Array.isArray((value as Record<string, unknown>).path) &&
    'equals' in (value as Record<string, unknown>)
  );
}

function evaluateFilter(
  row: Record<string, unknown>,
  filter: Record<string, unknown>,
): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === 'AND') {
      return (expected as Record<string, unknown>[]).every((sub) =>
        evaluateFilter(row, sub),
      );
    }
    if (key === 'OR') {
      return (expected as Record<string, unknown>[]).some((sub) =>
        evaluateFilter(row, sub),
      );
    }
    if (key === 'NOT') {
      return !evaluateFilter(row, expected as Record<string, unknown>);
    }
    const actual = row[key];
    if (
      expected !== null &&
      typeof expected === 'object' &&
      Array.isArray((expected as { in?: unknown }).in)
    ) {
      return (expected as { in: unknown[] }).in.includes(actual);
    }
    if (
      expected !== null &&
      typeof expected === 'object' &&
      'not' in expected
    ) {
      // SQL semantics: NULL is neither equal nor unequal to a value.
      const excluded = (expected as { not: unknown }).not;
      return actual !== null && actual !== undefined && actual !== excluded;
    }
    if (expected === null) {
      return actual === null || actual === undefined;
    }
    if (isJsonPathFilter(expected)) {
      const resolved = resolveJsonPath(actual, expected.path);
      if (expected.equals === Prisma.AnyNull) {
        return resolved === null || resolved === undefined;
      }
      return resolved === expected.equals;
    }
    if (
      expected !== null &&
      typeof expected === 'object' &&
      !Array.isArray(expected)
    ) {
      return evaluateFilter(
        (actual ?? {}) as Record<string, unknown>,
        expected as Record<string, unknown>,
      );
    }
    return actual === expected;
  });
}

function isVisible(execution: FakeExecution, organizationId: string): boolean {
  return evaluateFilter(
    execution as unknown as Record<string, unknown>,
    buildCustomerExecutionWhere(organizationId) as unknown as Record<
      string,
      unknown
    >,
  );
}

function batchParentExecution(
  overrides: Partial<FakeExecution> = {},
): FakeExecution {
  return {
    organizationId: 'org-1',
    isDeleted: false,
    canonicalId: BATCH_WORKFLOW_EXECUTION_ID,
    workflow: {
      organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
      isDeleted: false,
      systemWorkflowCanonicalId: BATCH_WORKFLOW_EXECUTION_ID,
    },
    ...overrides,
  };
}

function chatTurnExecution(
  overrides: Partial<FakeExecution> = {},
): FakeExecution {
  return {
    id: 'run-1',
    organizationId: 'org-1',
    isDeleted: false,
    userId: 'user-1',
    canonicalId: 'agent.turn.execute',
    source: 'AgentTurnAcceptanceService.accept',
    dispatchClass: 'interactive',
    threadId: 'thread-1',
    workflow: {
      organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
      isDeleted: false,
      systemWorkflowCanonicalId: 'agent.turn.execute',
    },
    ...overrides,
  };
}

function isCancellable(execution: FakeExecution): boolean {
  return evaluateFilter(
    execution as unknown as Record<string, unknown>,
    buildCancellableExecutionWhere(
      'org-1',
      'user-1',
      'run-1',
    ) as unknown as Record<string, unknown>,
  );
}

function isReadable(execution: FakeExecution): boolean {
  return evaluateFilter(
    execution as unknown as Record<string, unknown>,
    buildReadableExecutionWhere(
      'org-1',
      'user-1',
      'run-1',
    ) as unknown as Record<string, unknown>,
  );
}

describe('which runs a caller limited to some brands may be told about', () => {
  const toolRun = (userId: string) =>
    chatTurnExecution({
      canonicalId: 'agent.tool.get_review_queue',
      threadId: null,
      userId,
      workflow: {
        organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
        isDeleted: false,
        systemWorkflowCanonicalId: 'agent.tool.get_review_queue',
      },
    });
  const agentRun = (brandId: string) =>
    chatTurnExecution({
      result: { metadata: { brandId } },
      source: 'proactive',
      strategyId: 'strategy-1',
      userId: 'user-2',
    });
  const isTold = (execution: FakeExecution) =>
    evaluateFilter(
      execution as unknown as Record<string, unknown>,
      buildLimitedCallerRunWhere('org-1', 'user-1') as Record<string, unknown>,
    );

  it.each([
    ['their own tool call', toolRun('user-1'), true],
    [
      'a batch run they started',
      batchParentExecution({ userId: 'user-1' }),
      true,
    ],
    [
      "a teammate's batch run, which records no brand",
      batchParentExecution({ userId: 'user-2' }),
      false,
    ],
    ['an agent run for their brand', agentRun('brand-1'), true],
    ['an agent run for another brand', agentRun('brand-2'), false],
    ["a teammate's tool call", toolRun('user-2'), false],
  ])('%s', (_label, execution, expected) => {
    expect(runWithBrandLimit(['brand-1'], () => isTold(execution))).toBe(
      expected,
    );
  });

  it('holds what they may read by id to the same runs', () => {
    const teammates = batchParentExecution({ id: 'run-1', userId: 'user-2' });
    expect(isReadable(teammates)).toBe(true);
    runWithBrandLimit(['brand-1'], () => {
      expect(isReadable(teammates)).toBe(false);
      expect(isReadable(agentRun('brand-1'))).toBe(true);
      expect(isReadable(agentRun('brand-2'))).toBe(false);
    });
  });

  it('lists the batch runs of a limited caller, not those of others', async () => {
    const service = new WorkflowExecutionsService(
      {
        workflow: {
          findMany: async ({ where }: { where: Record<string, unknown> }) =>
            where.systemWorkflowCanonicalId === BATCH_WORKFLOW_EXECUTION_ID
              ? [{ id: 'batch' }]
              : [],
        },
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const where = await runWithBrandLimit(['brand-1'], () =>
      service.buildCustomerListWhere(
        'org-1',
        new WorkflowExecutionQueryDto(),
        'user-1',
      ),
    );
    const isListed = (userId: string) =>
      evaluateFilter(
        { ...batchParentExecution({ userId }), workflowId: 'batch' },
        where as Record<string, unknown>,
      );

    expect(isListed('user-1')).toBe(true);
    expect(isListed('user-2')).toBe(false);
  });

  it('leaves a caller who sees every brand unfiltered', () => {
    expect(isTold(toolRun('user-2'))).toBe(true);
  });
});

describe('who may read one run (behavioral)', () => {
  it.each([
    ['their own chat turn', chatTurnExecution(), true],
    [
      'their own card action',
      chatTurnExecution({ canonicalId: 'agent.thread.ui-action' }),
      true,
    ],
    [
      'a run in their customer activity',
      batchParentExecution({ id: 'run-1' }),
      true,
    ],
    ["a teammate's chat turn", chatTurnExecution({ userId: 'user-2' }), false],
    [
      "another organization's chat turn",
      chatTurnExecution({ organizationId: 'org-2' }),
      false,
    ],
    ['a deleted chat turn', chatTurnExecution({ isDeleted: true }), false],
    ['a different run id', chatTurnExecution({ id: 'run-2' }), false],
    [
      'a background agent run',
      chatTurnExecution({ dispatchClass: 'background' }),
      false,
    ],
    [
      'another hidden system workflow',
      chatTurnExecution({ canonicalId: 'some.other.system-workflow' }),
      false,
    ],
  ])('lets the caller read %s: %s', (_label, execution, expected) => {
    expect(isReadable(execution)).toBe(expected);
  });
});

describe('who may stop a run (behavioral)', () => {
  it('hides a chat turn from customer activity', () => {
    expect(isVisible(chatTurnExecution(), 'org-1')).toBe(false);
  });

  it.each([
    ['their own chat turn', chatTurnExecution(), true],
    [
      'their own card action',
      chatTurnExecution({ canonicalId: 'agent.thread.ui-action' }),
      true,
    ],
    [
      'their own answer to a question card',
      chatTurnExecution({ canonicalId: 'agent.thread.input-response' }),
      true,
    ],
    [
      'a run in their customer activity',
      batchParentExecution({ id: 'run-1' }),
      true,
    ],
    ["a teammate's chat turn", chatTurnExecution({ userId: 'user-2' }), false],
    [
      "another organization's chat turn",
      chatTurnExecution({ organizationId: 'org-2' }),
      false,
    ],
    ['a deleted chat turn', chatTurnExecution({ isDeleted: true }), false],
    ['a different run id', chatTurnExecution({ id: 'run-2' }), false],
    [
      'a background agent run',
      chatTurnExecution({ dispatchClass: 'background' }),
      false,
    ],
    [
      'an agent run outside a thread',
      chatTurnExecution({ threadId: null }),
      false,
    ],
    [
      'another hidden system workflow',
      chatTurnExecution({ canonicalId: 'some.other.system-workflow' }),
      false,
    ],
  ])('lets the caller stop %s: %s', (_label, execution, expected) => {
    expect(isCancellable(execution)).toBe(expected);
  });
});

describe('batch execution visibility (behavioral, #5398)', () => {
  it('includes a same-org batch parent execution', () => {
    expect(isVisible(batchParentExecution(), 'org-1')).toBe(true);
  });

  it('excludes a batch parent execution owned by another organization — the top-level org filter wins', () => {
    // The row itself belongs to org-1 (its own tenant); org-2 requesting it
    // must not see it, batch alternative or not.
    expect(isVisible(batchParentExecution(), 'org-2')).toBe(false);
  });

  it('excludes a non-batch hidden system workflow execution', () => {
    const execution = batchParentExecution({
      canonicalId: 'some.other.system.workflow',
      workflow: {
        organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
        isDeleted: false,
        systemWorkflowCanonicalId: 'some.other.system.workflow',
      },
    });
    expect(isVisible(execution, 'org-1')).toBe(false);
  });

  it('still includes an authored tenant workflow execution (regression)', () => {
    const execution: FakeExecution = {
      organizationId: 'org-1',
      isDeleted: false,
      workflow: { organizationId: 'org-1', isDeleted: false },
    };
    expect(isVisible(execution, 'org-1')).toBe(true);
  });

  it('still includes a proactive agent-turn execution (regression)', () => {
    const execution: FakeExecution = {
      organizationId: 'org-1',
      isDeleted: false,
      source: 'proactive',
      canonicalId: 'agent.turn.execute',
      strategyId: 'agent-1',
      workflow: {
        organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
        isDeleted: false,
        systemWorkflowCanonicalId: 'agent.turn.execute',
      },
    };
    expect(isVisible(execution, 'org-1')).toBe(true);
  });

  it.each([
    ['its own brand', 'brand-1', true],
    ['another brand', 'brand-2', false],
    ['no brand', undefined, false],
  ])(
    'shows a brand a batch run that records %s: %s -> %s',
    (_name, recorded, shown) => {
      const where = buildCustomerExecutionWhere('org-1', {
        brandId: 'brand-1',
      });
      expect(
        evaluateFilter(
          batchParentExecution({
            result: { metadata: recorded ? { brandId: recorded } : {} },
          }) as unknown as Record<string, unknown>,
          where as unknown as Record<string, unknown>,
        ),
      ).toBe(shown);
    },
  );

  it('still includes a brand-matching authored tenant workflow execution under brand filtering (regression)', () => {
    const where = buildCustomerExecutionWhere('org-1', { brandId: 'brand-1' });
    const execution: FakeExecution = {
      organizationId: 'org-1',
      isDeleted: false,
      workflow: {
        organizationId: 'org-1',
        isDeleted: false,
        brandId: 'brand-1',
      },
    };
    expect(
      evaluateFilter(
        execution as unknown as Record<string, unknown>,
        where as unknown as Record<string, unknown>,
      ),
    ).toBe(true);
  });
});

describe('customer execution visibility by workflow id', () => {
  const ids = {
    agentTurn: ['wf-agent'],
    authored: ['wf-1', 'wf-2'],
    batch: ['wf-batch'],
  };

  it('matches workflow ids instead of filtering through the workflow relation', () => {
    expect(buildCustomerExecutionWhere('org-1', {}, ids)).toEqual({
      organizationId: 'org-1',
      isDeleted: false,
      AND: [
        {
          OR: [
            { workflowId: { in: ['wf-1', 'wf-2'] } },
            {
              canonicalId: 'agent.turn.execute',
              source: 'proactive',
              strategyId: { not: null },
              workflowId: { in: ['wf-agent'] },
            },
            { workflowId: { in: ['wf-batch'] } },
          ],
        },
      ],
    });
    expect(
      JSON.stringify(buildCustomerExecutionWhere('org-1', {}, ids)),
    ).not.toContain('"workflow":');
  });

  it('keeps the brand and strategy filters on every arm for a brand view', () => {
    const where = buildCustomerExecutionWhere(
      'org-1',
      { brandId: 'brand-1', strategyId: 'agent-1', workflowId: 'wf-1' },
      ids,
    );
    expect(where).toMatchObject({
      organizationId: 'org-1',
      isDeleted: false,
      workflowId: 'wf-1',
      AND: [
        {
          OR: [
            { workflowId: { in: ['wf-1', 'wf-2'] } },
            expect.objectContaining({
              result: { path: ['metadata', 'brandId'], equals: 'brand-1' },
              workflowId: { in: ['wf-agent'] },
            }),
            {
              result: { path: ['metadata', 'brandId'], equals: 'brand-1' },
              workflowId: { in: ['wf-batch'] },
            },
          ],
        },
        { strategyId: 'agent-1' },
      ],
    });
  });

  it.each([
    ['both ends', { createdFrom: '2026-12-14', createdTo: '2026-12-21' }],
    ['only a start', { createdFrom: '2026-12-14' }],
    ['only an end', { createdTo: '2026-12-21' }],
  ])('bounds both filters by creation date with %s', (_name, query) => {
    const createdAt = {
      ...('createdFrom' in query
        ? { gte: new Date('2026-12-14T00:00:00.000Z') }
        : {}),
      ...('createdTo' in query
        ? { lt: new Date('2026-12-21T00:00:00.000Z') }
        : {}),
    };
    expect(buildCustomerExecutionWhere('org-1', query).createdAt).toEqual(
      createdAt,
    );
    expect(buildCustomerExecutionWhere('org-1', query, ids).createdAt).toEqual(
      createdAt,
    );
  });

  it('selects the same executions as the relation filter', () => {
    const authoredExecution: FakeExecution = {
      organizationId: 'org-1',
      isDeleted: false,
      workflowId: 'wf-1',
      workflow: { organizationId: 'org-1', isDeleted: false },
    };
    const agentTurn = (strategyId: string | null): FakeExecution => ({
      organizationId: 'org-1',
      isDeleted: false,
      workflowId: 'wf-agent',
      source: 'proactive',
      canonicalId: 'agent.turn.execute',
      result: { metadata: { brandId: 'brand-1' } },
      strategyId,
      workflow: {
        organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
        isDeleted: false,
        systemWorkflowCanonicalId: 'agent.turn.execute',
      },
    });
    const batchExecution = batchParentExecution({ workflowId: 'wf-batch' });
    const brandBatchExecution = batchParentExecution({
      result: { metadata: { brandId: 'brand-1' } },
      workflowId: 'wf-batch',
    });
    const hiddenSystem = batchParentExecution({
      workflowId: 'wf-other-system',
      canonicalId: 'some.other.system.workflow',
      workflow: {
        organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
        isDeleted: false,
        systemWorkflowCanonicalId: 'some.other.system.workflow',
      },
    });
    const rows = [
      authoredExecution,
      agentTurn('agent-1'),
      agentTurn(null),
      batchExecution,
      brandBatchExecution,
      hiddenSystem,
    ];

    for (const query of [
      {},
      { brandId: 'brand-1' },
      { strategyId: 'agent-1' },
    ]) {
      const viaRelation = buildCustomerExecutionWhere('org-1', query);
      const viaIds = buildCustomerExecutionWhere('org-1', query, {
        ...ids,
        // The resolver only returns this fixture's non-brand workflow for
        // unfiltered views.
        authored: 'brandId' in query ? [] : ids.authored,
      });
      expect(
        rows.filter((row) => evaluateFilter(row as never, viaIds as never)),
      ).toEqual(
        rows.filter((row) =>
          evaluateFilter(row as never, viaRelation as never),
        ),
      );
    }
  });
});

describe('resolveCustomerExecutionWorkflowIds', () => {
  function setup() {
    const findMany = vi.fn(
      async ({ where }: { where: { organizationId?: string } }) =>
        where.organizationId === SYSTEM_WORKFLOW_PRINCIPAL_ID
          ? [{ id: 'wf-system' }]
          : [{ id: 'wf-authored' }],
    );
    return { findMany, prisma: { workflow: { findMany } } as never };
  }

  it('resolves tenant workflows under the organization and system workflows under the system principal', async () => {
    const { findMany, prisma } = setup();

    await expect(
      resolveCustomerExecutionWorkflowIds(prisma, 'org-1'),
    ).resolves.toEqual({
      agentTurn: ['wf-system'],
      authored: ['wf-authored'],
      batch: ['wf-system'],
    });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: 'org-1',
          isDeleted: false,
          ...EXCLUDE_SYSTEM_WORKFLOW,
        }),
      }),
    );
  });

  it('scopes a brand view to that brand and keeps the shared batch workflow', async () => {
    const { findMany, prisma } = setup();

    const resolved = await resolveCustomerExecutionWorkflowIds(
      prisma,
      'org-1',
      {
        brandId: 'brand-1',
      },
    );

    expect(resolved.batch).toEqual(['wf-system']);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          brandId: 'brand-1',
          organizationId: 'org-1',
        }),
      }),
    );
  });
});
