import { readWorkflowAccounting } from '@api/collections/workflow-executions/services/workflow-accounting';
import {
  runWithWorkflowAccounting,
  validatedWorkflowAccountingAttribution,
  validatedWorkflowFundingAttribution,
  workflowAccountingAttribution,
} from '@api/collections/workflow-executions/services/workflow-accounting.context';
import { captureWorkflowCostEstimate } from '@api/collections/workflow-executions/services/workflow-cost-estimate';
import { reconcileWorkflowMediaCosts } from '@api/collections/workflow-executions/services/workflow-media-accounting-reconciliation';
import { createExecutableActionNode } from '@genfeedai/workflows/engine';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

function fixture() {
  return {
    ingredient: { findMany: vi.fn().mockResolvedValue([]) },
    model: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'model',
          key: 'model',
          provider: 'replicate',
          providerCostUsd: 0.01,
          pricingType: 'flat',
          updatedAt: new Date(),
        },
      ]),
    },
    workflowExecution: { findMany: vi.fn() },
    creditTransaction: { findMany: vi.fn().mockResolvedValue([]) },
    creditReservation: { findMany: vi.fn().mockResolvedValue([]) },
    llmVendorCost: { findMany: vi.fn().mockResolvedValue([]) },
    mediaVendorCost: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    workflowNodeContinuation: { findMany: vi.fn().mockResolvedValue([]) },
  };
}
type Projection = {
  include?: Record<string, unknown>;
  select?: Record<string, unknown>;
};

/** Applies a Prisma `include`/`select` to a stored row, as the database would. */
function project(
  row: Record<string, unknown>,
  args: Projection,
): Record<string, unknown> {
  if (!args.select) return row;
  return Object.fromEntries(
    Object.entries(args.select).map(([key, value]) => {
      const stored = row[key];
      return [
        key,
        Array.isArray(stored) && typeof value === 'object' && value
          ? stored.map((child) => project(child, value as Projection))
          : stored,
      ];
    }),
  );
}

const scope = {
  organizationId: 'org',
  workflowExecutionId: 'run',
  workflowNodeId: 'node',
  workflowOperationId: 'attempt',
};
describe('workflow accounting', () => {
  it('attributes aggregate funding explicitly without borrowing an unrelated current node scope', async () => {
    const prisma = {
      workflowExecution: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'funded-run',
          workflow: { brandId: 'brand-a' },
        }),
      },
    };
    await runWithWorkflowAccounting(scope, async () => {
      expect(
        await validatedWorkflowFundingAttribution(
          asPrismaService(prisma),
          'org',
          'funded-run',
        ),
      ).toEqual({ brandId: 'brand-a', workflowExecutionId: 'funded-run' });
    });
    expect(prisma.workflowExecution.findFirst).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'funded-run', organizationId: 'org', isDeleted: false },
      select: { id: true, workflow: { select: { brandId: true } } },
    });
  });
  it('rejects foreign or deleted explicit funding attribution before the hold can be written', async () => {
    const prisma = {
      workflowExecution: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    await expect(
      validatedWorkflowFundingAttribution(
        asPrismaService(prisma),
        'org',
        'foreign',
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        detail: expect.stringContaining('outside the organization'),
      }),
    });
  });

  it('isolates concurrent node and tenant attribution', async () => {
    const result = await Promise.all(
      ['a', 'b'].map((workflowNodeId) =>
        runWithWorkflowAccounting({ ...scope, workflowNodeId }, async () => {
          await Promise.resolve();
          expect(workflowAccountingAttribution('other-org')).toEqual({});
          return workflowAccountingAttribution('org').workflowNodeId;
        }),
      ),
    );
    expect(result).toEqual(['a', 'b']);
    expect(workflowAccountingAttribution('org')).toEqual({});
  });

  it('omits unavailable execution attribution while keeping tenant/deletion constraints', async () => {
    const prisma = {
      workflowExecution: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    await runWithWorkflowAccounting(scope, async () => {
      expect(
        await validatedWorkflowAccountingAttribution(
          asPrismaService(prisma),
          'org',
        ),
      ).toEqual({});
      expect(
        await validatedWorkflowAccountingAttribution(
          asPrismaService(prisma),
          'foreign',
        ),
      ).toEqual({});
    });
    expect(prisma.workflowExecution.findFirst).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'run', organizationId: 'org', isDeleted: false },
      select: { id: true },
    });
  });
  it('reads retry evidence without loading node input or output', async () => {
    const db = fixture();
    const stored = {
      id: 'run',
      status: 'COMPLETED',
      costEstimate: null,
      result: { marker: 'run-payload' },
      nodeResults: [
        {
          nodeId: 'node',
          retryCount: 1,
          input: { marker: 'node-input-payload' },
          output: { marker: 'node-output-payload' },
        },
      ],
    };
    let loaded = '';
    db.workflowExecution.findMany.mockImplementation(
      async (args: Projection) => {
        const rows = [project(stored, args)];
        loaded = JSON.stringify(rows);
        return rows;
      },
    );
    db.llmVendorCost.findMany.mockResolvedValue([
      {
        workflowExecutionId: 'run',
        workflowNodeId: 'node',
        vendorCostMicros: 0,
        costEvidence: 'pending',
        model: 'model',
        provider: 'replicate',
      },
    ]);

    const accounting = await readWorkflowAccounting(
      asPrismaService(db),
      'org',
      'run',
    );

    expect(accounting?.nodes[0]?.unresolvedReasons).toContain(
      'retry_reconciliation_required',
    );
    expect(loaded).not.toContain('payload');
  });
  it('keeps a refund without its debit indeterminate until debit evidence arrives', async () => {
    const db = fixture();
    db.workflowExecution.findMany.mockResolvedValue([
      {
        id: 'run',
        status: 'COMPLETED',
        costEstimate: null,
        nodeResults: [{ nodeId: 'node' }],
      },
    ]);
    const refund = {
      workflowExecutionId: 'run',
      workflowNodeId: 'node',
      amount: 2,
      category: 'refund',
    };
    db.creditTransaction.findMany.mockResolvedValue([refund]);
    const incomplete = await readWorkflowAccounting(
      asPrismaService(db),
      'org',
      'run',
    );
    expect(incomplete?.nodes[0]?.actualCredits).toBeNull();
    expect(incomplete?.nodes[0]?.unresolvedReasons).toContain(
      'refund_debit_evidence_missing',
    );
    db.creditTransaction.findMany.mockResolvedValue([
      refund,
      { ...refund, amount: 5, category: 'deduct' },
    ]);
    expect(
      (await readWorkflowAccounting(asPrismaService(db), 'org', 'run'))
        ?.nodes[0]?.actualCredits,
    ).toBe(3);
  });
  it('quotes real action envelopes and retains unresolved runtime duration', async () => {
    const db = fixture();
    const nodes = [
      createExecutableActionNode({
        actionId: 'imageGen',
        id: 'image',
        parameters: { model: 'model' },
      }),
    ];
    const first = await captureWorkflowCostEstimate(
      asPrismaService(db),
      'org',
      nodes,
    );
    expect(first.estimatedCredits).toBeGreaterThan(0);
    expect(first.nodes[0]?.model).toBe('model');
    db.model.findMany.mockResolvedValue([
      {
        id: 'model',
        key: 'model',
        provider: 'replicate',
        providerCostUsd: 0.01,
        pricingType: 'per-second',
        updatedAt: new Date(),
      },
    ]);
    const dynamic = await captureWorkflowCostEstimate(
      asPrismaService(db),
      'org',
      nodes,
    );
    expect(dynamic.estimatedCredits).toBeNull();
    expect(dynamic.nodes[0]?.unresolvedReason).toBe('runtime_duration');
  });
  it('leaves the estimate open when a provider render has no model to price', async () => {
    const estimate = await captureWorkflowCostEstimate(
      asPrismaService(fixture()),
      'org',
      [
        createExecutableActionNode({
          actionId: 'talkingHeadScript',
          id: 'script',
        }),
        createExecutableActionNode({ actionId: 'aiAvatarVideo', id: 'avatar' }),
      ],
    );

    // Pricing the render at zero told the user "3" for a run that cost 65.
    expect(estimate.estimatedCredits).toBeNull();
    expect(estimate.nodes.find(({ nodeId }) => nodeId === 'avatar')).toEqual(
      expect.objectContaining({
        estimatedCredits: null,
        unresolvedReason: 'model_unresolved',
      }),
    );
  });
  it('keeps refunds fractional, node totals exact, and missing provider evidence unavailable', async () => {
    const db = fixture();
    db.workflowExecution.findMany.mockResolvedValue([
      {
        id: 'run',
        status: 'COMPLETED',
        costEstimate: null,
        nodeResults: [{ nodeId: 'a' }, { nodeId: 'b' }],
      },
    ]);
    db.creditTransaction.findMany.mockResolvedValue([
      {
        workflowExecutionId: 'run',
        workflowNodeId: 'a',
        category: 'deduct',
        amount: 0.1,
      },
      {
        workflowExecutionId: 'run',
        workflowNodeId: 'a',
        category: 'refund',
        amount: 0.03,
      },
      {
        workflowExecutionId: 'run',
        workflowNodeId: 'b',
        category: 'deduct',
        amount: 0.2,
      },
    ]);
    const result = await readWorkflowAccounting(
      asPrismaService(db),
      'org',
      'run',
    );
    expect(result?.actualCredits).toBe(0.27);
    expect(result?.nodes[0]?.knownActualCredits).toBe(0.07);
    expect(result?.actualProviderCostMicros).toBeNull();
    expect(result?.estimatedCredits).toBeNull();
    expect(db.creditTransaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: 'org',
          workflowExecutionId: { in: ['run'] },
          isDeleted: false,
        },
      }),
    );
  });
  it('preserves pending reservations and incorporates late cancelled-run evidence', async () => {
    const db = fixture();
    db.workflowExecution.findMany.mockResolvedValue([
      {
        id: 'run',
        status: 'CANCELLED',
        costEstimate: null,
        nodeResults: [{ nodeId: 'a' }],
      },
    ]);
    db.creditReservation.findMany.mockResolvedValue([
      {
        workflowExecutionId: 'run',
        workflowNodeId: 'a',
        amount: 3.5,
        status: 'RESERVED',
      },
    ]);
    expect(
      (await readWorkflowAccounting(asPrismaService(db), 'org', 'run'))
        ?.nodes[0]?.state,
    ).toBe('reserved');
    db.creditReservation.findMany.mockResolvedValue([]);
    db.creditTransaction.findMany.mockResolvedValue([
      {
        workflowExecutionId: 'run',
        workflowNodeId: 'a',
        amount: 1.25,
        category: 'deduct',
      },
    ]);
    expect(
      (await readWorkflowAccounting(asPrismaService(db), 'org', 'run'))
        ?.actualCredits,
    ).toBe(1.25);
  });

  describe('steps without a billing record', () => {
    const quote = (nodeId: string, estimatedCredits: number | null) => ({
      estimatedCredits,
      estimatedProviderCostMicros: null,
      model: null,
      nodeId,
      nodeType: 'action',
      pricing: null,
      pricingFingerprint: null,
      provider: null,
      quantity: null,
      unresolvedReason: estimatedCredits === null ? 'runtime_inputs' : null,
    });
    const read = async (
      nodes: ReturnType<typeof quote>[],
      ran: string[],
      arrange: (db: ReturnType<typeof fixture>) => void = () => undefined,
    ) => {
      const db = fixture();
      db.workflowExecution.findMany.mockResolvedValue([
        {
          costEstimate: {
            brandId: null,
            capturedAt: '2026-12-01T00:00:00.000Z',
            estimatedCredits: null,
            estimatedProviderCostMicros: null,
            knownEstimatedCredits: 0,
            knownEstimatedProviderCostMicros: 0,
            nodes,
            version: 1,
          },
          id: 'run',
          nodeResults: ran.map((nodeId) => ({ nodeId })),
          status: 'FAILED',
        },
      ]);
      db.creditTransaction.findMany.mockResolvedValue([
        {
          amount: 8,
          category: 'deduct',
          workflowExecutionId: 'run',
          workflowNodeId: 'image',
        },
      ]);
      arrange(db);
      return readWorkflowAccounting(asPrismaService(db), 'org', 'run');
    };

    it('totals a run whose other steps are priced at zero', async () => {
      const result = await read(
        [quote('image', 8), quote('save', 0)],
        ['image', 'save'],
      );
      expect(result?.actualCredits).toBe(8);
    });

    it('totals a run that stopped before a paid step started', async () => {
      const result = await read(
        [quote('image', 8), quote('video', 89)],
        ['image'],
      );
      expect(result?.actualCredits).toBe(8);
    });

    it('keeps the total open when a paid step ran without a record', async () => {
      const result = await read(
        [quote('image', 8), quote('video', 89)],
        ['image', 'video'],
      );
      expect(result?.actualCredits).toBeNull();
      expect(result?.knownActualCredits).toBe(8);
    });

    it('keeps the total open when a step priced at zero spent at a provider', async () => {
      const result = await read(
        [quote('image', 8), quote('save', 0)],
        ['image', 'save'],
        (db) =>
          db.llmVendorCost.findMany.mockResolvedValue([
            {
              costEvidence: 'observed',
              model: 'm',
              provider: 'p',
              vendorCostMicros: 10,
              workflowExecutionId: 'run',
              workflowNodeId: 'save',
            },
          ]),
      );
      expect(result?.actualCredits).toBeNull();
    });
  });

  it('does not declare avatar credits free before its debit receipt arrives', async () => {
    const db = fixture();
    db.workflowExecution.findMany.mockResolvedValue([
      {
        id: 'run',
        status: 'COMPLETED',
        costEstimate: null,
        nodeResults: [{ nodeId: 'avatar' }],
      },
    ]);
    db.mediaVendorCost.findMany.mockResolvedValue([
      {
        workflowExecutionId: 'run',
        workflowNodeId: 'avatar',
        costEvidence: 'observed',
        vendorCostMicros: 2000,
        pricingSnapshot: {
          billingDisposition: 'pending_charge',
          isByok: false,
        },
      },
    ]);
    expect(
      (await readWorkflowAccounting(asPrismaService(db), 'org', 'run'))
        ?.nodes[0]?.actualCredits,
    ).toBeNull();
    db.creditTransaction.findMany.mockResolvedValue([
      {
        workflowExecutionId: 'run',
        workflowNodeId: 'avatar',
        category: 'deduct',
        amount: 5,
      },
    ]);
    expect(
      (await readWorkflowAccounting(asPrismaService(db), 'org', 'run'))
        ?.nodes[0]?.actualCredits,
    ).toBe(5);
  });
  it('does not infer platform spend from an avatar snapshot with unknown key ownership', async () => {
    const db = fixture();
    db.mediaVendorCost.findMany.mockResolvedValue([
      {
        id: 'intent',
        ingredientId: 'asset',
        pricingSnapshot: {
          providerCostUsd: 0.1,
          pricingType: 'flat',
          isByok: null,
        },
      },
    ]);
    db.ingredient.findMany.mockResolvedValue([
      {
        id: 'asset',
        metadata: { width: 1, height: 1, duration: 1, isDeleted: false },
      },
    ]);
    await reconcileWorkflowMediaCosts(asPrismaService(db), 'org', ['run']);
    expect(db.mediaVendorCost.updateMany).not.toHaveBeenCalled();
  });
  it('does not query ledgers for another tenant execution', async () => {
    const db = fixture();
    db.workflowExecution.findMany.mockResolvedValue([]);
    expect(
      await readWorkflowAccounting(asPrismaService(db), 'org', 'foreign'),
    ).toBeNull();
    expect(db.creditTransaction.findMany).not.toHaveBeenCalled();
  });
  it('recovers a failed completion write from persisted output using submission pricing', async () => {
    const db = fixture();
    db.mediaVendorCost.findMany.mockResolvedValue([
      {
        id: 'intent',
        ingredientId: 'output',
        pricingSnapshot: {
          providerCostUsd: 0.1,
          pricingType: 'per-second',
          isByok: false,
        },
      },
    ]);
    db.ingredient.findMany.mockResolvedValue([
      {
        id: 'output',
        metadata: { duration: 2.5, width: 100, height: 100, isDeleted: false },
      },
    ]);
    await reconcileWorkflowMediaCosts(asPrismaService(db), 'org', ['run']);
    expect(db.mediaVendorCost.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'intent',
        organizationId: 'org',
        isDeleted: false,
        costEvidence: { in: ['pending', 'unknown'] },
      },
      data: {
        units: 2.5,
        isByok: false,
        vendorCostMicros: 250000,
        costEvidence: 'calculated',
      },
    });
  });
});
