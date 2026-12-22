import {
  buildClipperAnalysisWorkflowDefinition,
  CLIPPER_ANALYSIS_ACTION_IDS,
} from '@api/collections/clipper-projects/services/clipper-analysis-workflow-definition';
import {
  buildHiddenSystemWorkflowMetadata,
  HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
  SYSTEM_WORKFLOW_METADATA_KEY,
  SYSTEM_WORKFLOW_PRINCIPAL_ID,
} from '@api/collections/workflows/system-workflow.contract';
import type { SystemWorkflowGraphDefinition } from '@api/collections/workflows/system-workflow-definition';
import {
  admitTenantActionsOnly,
  createSystemActionAdmission,
} from '@api/collections/workflows/utils/reserved-system-action-admission.util';
import { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';
import { buildWorkflowVersionDefinition } from '@api/collections/workflows/workflow-version-definition';
import { createGenfeedActionNode } from '@genfeedai/actions';
import type { ExecutionContext } from '@genfeedai/workflows/engine';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

function systemWorkflow(
  canonicalId: string,
  actionId: string,
  parameters: Record<string, unknown> = {},
): SystemWorkflowGraphDefinition {
  return {
    canonicalId,
    definition: {
      edges: [],
      nodes: [createGenfeedActionNode({ actionId, id: 'act', parameters })],
    },
    description: 'Fixture workflow',
    label: 'Fixture workflow',
    resultNodeId: 'act',
    retention: SystemWorkflowRetention.BACKGROUND,
  };
}

function fixture(definition = buildClipperAnalysisWorkflowDefinition()) {
  const pin = buildWorkflowVersionDefinition(definition.definition);
  const row = {
    workflowVersion: {
      id: 'version',
      workflowId: 'mirror',
      organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
      userId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
      contentHash: pin.contentHash,
      graph: pin.graph,
      inputSchema: pin.inputSchema,
      workflow: {
        isDeleted: false,
        organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
        userId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
        metadata: {
          sourceType: HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
          [SYSTEM_WORKFLOW_METADATA_KEY]: buildHiddenSystemWorkflowMetadata({
            canonicalId: definition.canonicalId,
          }),
        },
      },
    },
  };
  const prisma = {
    workflowExecution: { findFirst: vi.fn().mockResolvedValue(row) },
    workflowVersion: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  const context: ExecutionContext = {
    executionId: 'execution',
    workflowId: 'mirror',
    workflowVersionId: 'version',
    runId: 'run',
    organizationId: 'tenant',
    userId: 'actor',
  };
  const definitions = new Map([[definition.canonicalId, definition]]);
  const admit = createSystemActionAdmission(
    asPrismaService(prisma),
    definitions,
  );
  const target = {
    actionId: CLIPPER_ANALYSIS_ACTION_IDS.PREPARE_SOURCE as string,
    nodeId: 'prepare-source',
    parameters: {} as Record<string, unknown>,
  };
  const request = () => ({
    actionId: target.actionId,
    context,
    inputs: new Map<string, unknown>(),
    node: {
      config: {
        actionId: target.actionId,
        parameters: target.parameters,
      },
      id: target.nodeId,
      inputs: [],
      label: target.nodeId,
      type: 'genfeedAction',
    },
  });
  return {
    context,
    definitions,
    prisma,
    request,
    row,
    run: () => admit(request()),
    target,
  };
}

function systemFixture(
  actionId: string,
  parameters: Record<string, unknown> = {},
  canonicalId = 'fixture-workflow',
) {
  const f = fixture(systemWorkflow(canonicalId, actionId, parameters));
  Object.assign(f.target, { actionId, nodeId: 'act', parameters });
  return f;
}

/** The same node in a graph the organization owns. */
function tenantFixture(
  actionId: string,
  parameters: Record<string, unknown> = {},
) {
  const f = systemFixture(actionId, parameters);
  f.row.workflowVersion.organizationId = 'tenant';
  f.row.workflowVersion.userId = 'actor';
  f.row.workflowVersion.workflow.organizationId = 'tenant';
  f.row.workflowVersion.workflow.userId = 'actor';
  return f;
}

describe('reserved Clip action execution authority', () => {
  it('admits only the registered graph pinned to the tenant execution and actor', async () => {
    const f = fixture();
    await f.run();
    expect(f.prisma.workflowExecution.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'execution',
          workflowId: 'mirror',
          workflowVersionId: 'version',
          organizationId: 'tenant',
          userId: 'actor',
          isDeleted: false,
        },
      }),
    );
  });
  it('rejects an unscoped or foreign execution before any action', async () => {
    const f = fixture();
    f.prisma.workflowExecution.findFirst.mockResolvedValue(null);
    await expect(f.run()).rejects.toThrow('registered execution');
  });
  it('does not authorize a copied tenant graph with genuine system metadata', async () => {
    const f = fixture();
    f.row.workflowVersion.organizationId = 'tenant';
    f.row.workflowVersion.workflow.organizationId = 'tenant';
    await expect(f.run()).rejects.toThrow('registered execution');
  });
  it('rejects a stored graph changed without changing its declared hash', async () => {
    const f = fixture();
    f.row.workflowVersion.graph = { ...f.row.workflowVersion.graph, nodes: [] };
    await expect(f.run()).rejects.toThrow('registered definition');
  });
  it('does not allow one registered action to run at another graph node', async () => {
    const f = fixture();
    f.target.nodeId = 'transcribe';
    await expect(f.run()).rejects.toThrow('registered execution');
  });
  it('rejects retired mirrors and altered version declarations', async () => {
    const f = fixture();
    f.row.workflowVersion.workflow.isDeleted = true;
    await expect(f.run()).rejects.toThrow('registered execution');
    f.row.workflowVersion.workflow.isDeleted = false;
    f.row.workflowVersion.contentHash = `sha256:v1:${'0'.repeat(64)}`;
    await expect(f.run()).rejects.toThrow('registered definition');
  });
});

describe('system action execution authority', () => {
  const sweepAction = 'review-gate.timeout.discover';

  it('admits a registered system workflow run', async () => {
    await expect(systemFixture(sweepAction).run()).resolves.toBeUndefined();
  });

  it('admits a run queued with an earlier version of the definition', async () => {
    const f = systemFixture(sweepAction);
    f.definitions.set(
      'fixture-workflow',
      systemWorkflow('fixture-workflow', 'review-gate.timeout.resolve'),
    );
    await expect(f.run()).resolves.toBeUndefined();
  });

  it('refuses a graph the organization owns, whatever its metadata says', async () => {
    await expect(tenantFixture(sweepAction).run()).rejects.toThrow(
      'not available in this workflow',
    );
  });

  it.each([
    [
      'is not registered',
      (f: ReturnType<typeof systemFixture>) => f.definitions.clear(),
    ],
    [
      'is retired',
      (f: ReturnType<typeof systemFixture>) => {
        f.row.workflowVersion.workflow.isDeleted = true;
      },
    ],
    [
      'does not hold the node',
      (f: ReturnType<typeof systemFixture>) => {
        f.target.nodeId = 'other';
      },
    ],
    [
      'has no execution',
      (f: ReturnType<typeof systemFixture>) => {
        f.context.executionId = undefined;
      },
    ],
  ])('refuses a run whose workflow %s', async (_case, change) => {
    const f = systemFixture(sweepAction);
    change(f);
    await expect(f.run()).rejects.toThrow('not available in this workflow');
  });

  it('admits a content pipeline, whose workflow id is built per run', async () => {
    const f = systemFixture(
      'content.pipeline.resolve-context',
      {},
      'content-pipeline:brand:run',
    );
    f.definitions.clear();
    await expect(f.run()).resolves.toBeUndefined();
  });

  it('keeps admitting the nodes of an execution it has already verified', async () => {
    const f = systemFixture(sweepAction);
    await f.run();
    f.prisma.workflowExecution.findFirst.mockResolvedValue(null);
    await expect(f.run()).resolves.toBeUndefined();
  });

  it('holds the input of every action to its own organization', async () => {
    const f = tenantFixture('workflow.for-each', {
      childWorkflowId: 'article.generation',
      itemInputKey: 'request',
      items: [{ organizationId: 'other' }],
    });
    await expect(f.run()).rejects.toThrow('own organization');
  });

  it('refuses to start a system workflow the catalog does not start', async () => {
    const f = tenantFixture('workflow.run-child', {
      childWorkflowId: 'review-gate-timeout-sweep',
    });
    await expect(f.run()).rejects.toThrow('cannot start workflow');
  });

  it('runs a workflow version of the organization once per item', async () => {
    const f = tenantFixture('workflow.for-each', {
      childWorkflowId: 'mine',
      childWorkflowVersionId: 'mine-1',
      items: [],
    });
    await expect(f.run()).rejects.toThrow('of this organization');
    f.prisma.workflowVersion.findFirst.mockResolvedValue({ id: 'mine-1' });
    await expect(f.run()).resolves.toBeUndefined();
    expect(f.prisma.workflowVersion.findFirst).toHaveBeenLastCalledWith({
      select: { id: true },
      where: {
        id: 'mine-1',
        organizationId: 'tenant',
        workflow: { isDeleted: false, organizationId: 'tenant' },
        workflowId: 'mine',
      },
    });
  });

  it('holds every graph to tenant limits before system workflows register', async () => {
    const f = systemFixture(sweepAction);
    await expect(admitTenantActionsOnly(f.request())).rejects.toThrow(
      'not available in this workflow',
    );
  });
});
