import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { CreateWorkflowDto } from '@api/collections/workflows/dto/create-workflow.dto';
import { buildWorkflowCreatePayload } from '@api/collections/workflows/services/workflow-create-payload.util';
import {
  appendWorkflowVersion,
  buildWorkflowVersionDefinition,
  createVersionedWorkflow,
  hydrateWorkflowDefinition,
  splitWorkflowDefinition,
} from '@api/collections/workflows/workflow-version-definition';
import { createGenfeedActionNode } from '@genfeedai/actions';
import { ActionOrigin } from '@genfeedai/contracts';
import { describe, expect, it, vi } from 'vitest';

describe('buildWorkflowVersionDefinition', () => {
  it('keeps the historical hash for code-authored graphs with no edge style', () => {
    expect(buildWorkflowVersionDefinition({}).contentHash).toBe(
      'sha256:v1:d9c9b01f8619d9247a565fc2b5a99a8a20b78611ca9fa4860e3bfff75960ce79',
    );
  });

  it('round-trips edge style in the version graph and includes it in the hash', () => {
    const { definition, workflow } = splitWorkflowDefinition(
      buildWorkflowCreatePayload({
        defaultLabel: 'Styled graph',
        organizationId: 'org-1',
        userId: 'user-1',
        workflowData: Object.assign(new CreateWorkflowDto(), {
          label: 'Styled graph',
          edgeStyle: 'straight',
          nodes: [],
          edges: [],
        }),
      }),
    );
    expect(workflow).not.toHaveProperty('edgeStyle');
    const stored = buildWorkflowVersionDefinition(definition);
    expect(stored.graph).toHaveProperty('edgeStyle', 'straight');
    const restored = hydrateWorkflowDefinition({
      id: 'workflow-1',
      currentVersion: {
        id: 'version-1',
        version: 1,
        graph: stored.graph,
        inputSchema: stored.inputSchema,
      },
    });
    expect(restored).toHaveProperty('edgeStyle', 'straight');
    const changed = buildWorkflowVersionDefinition(
      splitWorkflowDefinition({ edgeStyle: 'smoothstep', nodes: [], edges: [] })
        .definition,
    );
    expect(changed.contentHash).not.toBe(stored.contentHash);
  });

  it('restores the default for versions saved before edge style was persisted', () => {
    expect(
      hydrateWorkflowDefinition({
        id: 'workflow-1',
        currentVersion: {
          id: 'version-1',
          version: 1,
          graph: { nodes: [], edges: [] },
          inputSchema: [],
        },
      }),
    ).toHaveProperty('edgeStyle', 'default');
  });
  it('persists explicit action nodes and workflow inputs as one graph', () => {
    const definition = buildWorkflowVersionDefinition({
      nodes: [
        {
          data: {
            config: {
              inputName: 'youtubeUrl',
              inputType: 'text',
              required: true,
            },
            label: 'YouTube URL',
          },
          id: 'youtube-url',
          position: { x: 0, y: 0 },
          type: 'workflowInput',
        },
        createGenfeedActionNode({
          actionId: 'uploaded-video.resolve-source',
          id: 'resolve-source',
        }),
      ],
    });

    expect(definition.graph.nodes.map((node) => node.type)).toEqual([
      'workflowInput',
      'genfeedAction',
    ]);
  });

  it('rejects product node types that bypass the action catalog', () => {
    expect(() =>
      buildWorkflowVersionDefinition({
        nodes: [
          {
            data: { config: {}, label: 'Legacy generation' },
            id: 'legacy-image',
            position: { x: 0, y: 0 },
            type: 'imageGen',
          },
        ],
      }),
    ).toThrow('use a registered Genfeed action node');
  });

  it('rejects action nodes whose action ID is not registered', () => {
    expect(() =>
      buildWorkflowVersionDefinition({
        nodes: [
          {
            data: {
              config: { actionId: 'missing.action', parameters: {} },
              label: 'Missing action',
            },
            id: 'missing-action',
            position: { x: 0, y: 0 },
            type: 'genfeedAction',
          },
        ],
      }),
    ).toThrow('references unknown Genfeed action missing.action');
  });

  it('rejects cycles before persisting an immutable graph version', () => {
    expect(() =>
      buildWorkflowVersionDefinition({
        edges: [
          { id: 'a-b', source: 'a', target: 'b' },
          { id: 'b-a', source: 'b', target: 'a' },
        ],
        nodes: [
          {
            data: { config: {}, label: 'A' },
            id: 'a',
            position: { x: 0, y: 0 },
            type: 'condition',
          },
          {
            data: { config: {}, label: 'B' },
            id: 'b',
            position: { x: 100, y: 0 },
            type: 'condition',
          },
        ],
      }),
    ).toThrow('Workflow contains a cycle');
  });

  it('rejects edges and locked IDs that reference missing nodes', () => {
    expect(() =>
      buildWorkflowVersionDefinition({
        edges: [{ id: 'missing-edge', source: 'condition', target: 'missing' }],
        lockedNodeIds: ['also-missing'],
        nodes: [
          {
            data: { config: {}, label: 'Condition' },
            id: 'condition',
            position: { x: 0, y: 0 },
            type: 'condition',
          },
        ],
      }),
    ).toThrow('references non-existent target node');
  });
});

describe('createVersionedWorkflow', () => {
  it('creates the workflow already pinned to its preallocated immutable version', async () => {
    const workflowCreate = vi.fn().mockImplementation(({ data }) =>
      Promise.resolve({
        id: 'workflow-1',
        organizationId: data.organizationId,
        userId: data.userId,
      }),
    );
    const versionCreate = vi.fn().mockResolvedValue({ id: 'version-1' });
    const findFirstOrThrow = vi.fn().mockResolvedValue({
      currentVersion: { id: 'version-1', version: 1 },
      id: 'workflow-1',
    });
    const transaction = {
      workflow: { create: workflowCreate, findFirstOrThrow },
      workflowVersion: { create: versionCreate },
    };

    await createVersionedWorkflow(
      transaction as never,
      {
        organizationId: 'organization-1',
        userId: 'user-1',
      },
      {},
    );

    const currentVersionId = workflowCreate.mock.calls[0]?.[0].data
      .currentVersionId as string;
    expect(currentVersionId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(versionCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id: currentVersionId,
        organizationId: 'organization-1',
        userId: 'user-1',
        version: 1,
        workflowId: 'workflow-1',
      }),
    });
    expect(findFirstOrThrow).toHaveBeenCalledWith({
      include: { currentVersion: true },
      where: {
        id: 'workflow-1',
        isDeleted: false,
        organizationId: 'organization-1',
      },
    });
  });

  it('records the surface the first version was saved from', async () => {
    const versionCreate = vi.fn().mockResolvedValue({ id: 'version-1' });
    const transaction = {
      workflow: {
        create: vi.fn().mockResolvedValue({
          id: 'workflow-1',
          organizationId: 'organization-1',
          userId: 'user-1',
        }),
        findFirstOrThrow: vi.fn().mockResolvedValue({ id: 'workflow-1' }),
      },
      workflowVersion: { create: versionCreate },
    };

    await runWithActionOrigin({ origin: ActionOrigin.UI }, () =>
      createVersionedWorkflow(
        transaction as never,
        {
          brandId: 'brand-1',
          organizationId: 'organization-1',
          userId: 'user-1',
        },
        {},
        { brandLimit: { brandIds: ['brand-1'], heldByUserId: 'user-2' } },
      ),
    );

    const { createdOrigin, graph } = versionCreate.mock.calls[0][0].data;
    expect(createdOrigin).toBe(ActionOrigin.UI);
    // The brands of whoever saved it, without saying who.
    expect(graph.brandLimit).toEqual(['brand-1']);
    expect(JSON.stringify(graph)).not.toContain('user-2');
  });
});

describe('storing a graph an organization may not run', () => {
  const definition = {
    edges: [],
    nodes: [
      createGenfeedActionNode({
        actionId: 'review-gate.timeout.discover',
        id: 'act',
      }),
    ],
  };
  const refusal =
    'Workflow node act: Action review-gate.timeout.discover is not available in this workflow';

  function createTransaction(organizationId: string) {
    const stored: unknown[] = [];
    const record = vi.fn(async ({ data }) => {
      stored.push(data);
      return { id: 'workflow-1', organizationId, userId: 'user-1' };
    });
    return {
      stored,
      transaction: {
        workflow: {
          create: record,
          findFirstOrThrow: vi.fn().mockResolvedValue({ id: 'workflow-1' }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        workflowVersion: { create: record },
      } as never,
    };
  }

  it('refuses a new workflow before writing anything', async () => {
    const { stored, transaction } = createTransaction('organization-1');

    await expect(
      createVersionedWorkflow(
        transaction,
        { organizationId: 'organization-1', userId: 'user-1' },
        definition,
      ),
    ).rejects.toThrow(refusal);
    expect(stored).toEqual([]);
  });

  it('refuses a new version of an existing workflow', async () => {
    const { stored, transaction } = createTransaction('organization-1');

    await expect(
      appendWorkflowVersion(
        transaction,
        {
          id: 'workflow-1',
          organizationId: 'organization-1',
          userId: 'user-1',
          version: 1,
          versionId: 'version-1',
        },
        buildWorkflowVersionDefinition(definition),
        {},
      ),
    ).rejects.toThrow(refusal);
    expect(stored).toEqual([]);
  });

  it('stores it for the platform principal', async () => {
    const { stored, transaction } = createTransaction('genfeed-public-tools');

    await createVersionedWorkflow(
      transaction,
      {
        organizationId: 'genfeed-public-tools',
        userId: 'genfeed-public-tools',
      },
      definition,
    );

    expect(stored).toHaveLength(2);
  });
});

describe('appendWorkflowVersion', () => {
  it('records the surface each later version was saved from', async () => {
    const versionCreate = vi.fn().mockResolvedValue({ id: 'version-2' });
    const transaction = {
      workflow: {
        findFirstOrThrow: vi.fn().mockResolvedValue({ id: 'workflow-1' }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      workflowVersion: { create: versionCreate },
    };

    await runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
      appendWorkflowVersion(
        transaction as never,
        {
          id: 'workflow-1',
          organizationId: 'organization-1',
          userId: 'user-1',
          version: 1,
          versionId: 'version-1',
        },
        buildWorkflowVersionDefinition({}),
        {},
      ),
    );

    expect(versionCreate.mock.calls[0]?.[0].data).toMatchObject({
      createdOrigin: ActionOrigin.MCP,
      version: 2,
    });
  });
});
