import { WorkflowEntity } from '@api/collections/workflows/entities/workflow.entity';
import { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Json = Record<string, unknown>;

const logger = { debug: vi.fn(), error: vi.fn(), log: vi.fn(), warn: vi.fn() };

function createHarness() {
  const workflowCreate = vi.fn(async (args: { data: Json }) => ({
    ...args.data,
    id: 'wf-1',
  }));
  const versionCreate = vi.fn(async (_args: { data: { graph: Json } }) => ({
    id: 'version-2',
  }));
  const transaction = {
    workflow: {
      create: workflowCreate,
      findFirstOrThrow: vi.fn().mockResolvedValue({
        currentVersion: {
          graph: { edges: [], lockedNodeIds: [], nodes: [] },
          id: 'version-2',
          inputSchema: [],
          version: 2,
        },
        id: 'wf-1',
        organizationId: 'org-1',
        userId: 'user-1',
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    workflowVersion: { create: versionCreate },
  };
  const prisma = {
    $transaction: vi.fn(async (callback: (tx: typeof transaction) => unknown) =>
      callback(transaction),
    ),
    brand: { findFirst: vi.fn().mockResolvedValue({ id: 'brand-1' }) },
  };
  const service = new WorkflowsService(
    prisma as never,
    logger as never,
    { get: vi.fn(() => undefined) } as never,
  );
  vi.spyOn(service, 'findOne').mockResolvedValue(
    Object.assign(new WorkflowEntity({}), {
      edges: [],
      id: 'wf-1',
      inputVariables: [],
      lockedNodeIds: [],
      nodes: [],
      organizationId: 'org-1',
      userId: 'user-1',
      version: 1,
      versionId: 'version-1',
    }),
  );
  return { service, versionCreate, workflowCreate };
}

const dto = {
  edges: [],
  label: 'Daily posts',
  nodes: [],
  organizationId: 'org-1',
  userId: 'user-1',
};

describe('WorkflowsService under a brand-limited API key', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps the key brands on the version it creates', async () => {
    const { service, versionCreate } = createHarness();

    await runWithBrandLimit(['brand-1'], () =>
      service.create({ ...dto, brandId: 'brand-1' } as never),
    );

    expect(versionCreate.mock.calls[0]?.[0].data.graph).toMatchObject({
      brandLimit: ['brand-1'],
    });
  });

  it('refuses a workflow with no brand', async () => {
    const { service, workflowCreate } = createHarness();

    await expect(
      runWithBrandLimit(['brand-1'], () => service.create(dto as never)),
    ).rejects.toThrow("Choose one of this API key's brands for the workflow.");
    expect(workflowCreate).not.toHaveBeenCalled();
  });

  it('keeps that a member may use shared characters on what they save', async () => {
    const { service, versionCreate } = createHarness();
    const stored = {
      brandLimit: ['brand-1'],
      brandLimitSharedCharactersIn: 'org-1',
    };

    await runWithBrandLimit(
      ['brand-1'],
      async () => {
        await service.create({ ...dto, brandId: 'brand-1' } as never);
        await service.patch('wf-1', { edges: [] });
      },
      'org-1',
    );

    expect(versionCreate.mock.calls.map(([{ data }]) => data.graph)).toEqual([
      expect.objectContaining(stored),
      expect.objectContaining(stored),
    ]);
    await expect(
      runWithBrandLimit(
        ['brand-1'],
        () => service.create(dto as never),
        'org-1',
      ),
    ).rejects.toThrow('Choose one of your brands for the workflow.');
  });

  it('keeps the key brands on the version an edit appends', async () => {
    const { service, versionCreate } = createHarness();

    await runWithBrandLimit(['brand-1'], () =>
      service.patch('wf-1', { edges: [] }),
    );

    expect(versionCreate.mock.calls[0]?.[0].data.graph).toMatchObject({
      brandLimit: ['brand-1'],
    });
  });

  it('leaves the graph of everyone else unmarked', async () => {
    const { service, versionCreate } = createHarness();

    await service.create(dto as never);
    await service.patch('wf-1', { edges: [] });

    for (const [{ data }] of versionCreate.mock.calls) {
      expect(data.graph).not.toHaveProperty('brandLimit');
    }
  });
});
