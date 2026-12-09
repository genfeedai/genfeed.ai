import { WorkflowEntity } from '@api/collections/workflows/entities/workflow.entity';
import { FeaturedWorkflowsService } from '@api/collections/workflows/services/featured-workflows.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import { buildSystemWorkflowMetadata } from '@api/collections/workflows/system-workflow.contract';
import { EXCLUDE_SYSTEM_WORKFLOW } from '@api/collections/workflows/utils/workflow-list-where.util';
import { SYSTEM_WORKFLOW_CATALOG } from '@api/collections/workflows/workflows.tokens';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { MarketplaceApiClient } from '@api/marketplace-integration/marketplace-api-client';
import { WorkflowExecutionTrigger, WorkflowStatus } from '@genfeedai/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const schedulePrincipal = {
  apiKeyId: 'key-1',
  isApiKey: true,
  organizationId: 'org-1',
  scopes: ['workflows:write', 'brands:read'],
  userId: 'user-1',
};
const expectedScheduleActor = {
  apiKeyId: 'key-1',
  isApiKey: true,
  organizationId: 'org-1',
  scopes: ['brands:read', 'workflows:write'],
  userId: 'user-1',
};

const emptyModuleRef = { get: vi.fn(() => undefined) };

describe('WorkflowsService template creation', () => {
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
  const brandFindFirst = vi.fn();

  let service: WorkflowsService;

  beforeEach(() => {
    vi.clearAllMocks();
    brandFindFirst.mockResolvedValue({ id: 'brand-1' });
    service = new WorkflowsService(
      { brand: { findFirst: brandFindFirst } } as never,
      logger as never,
      emptyModuleRef as never,
    );
    vi.spyOn(service, 'create').mockResolvedValue({
      id: 'workflow-1',
      label: 'Workflow: release-loop',
      metadata: {},
      nodes: [],
    } as never);
    vi.spyOn(service, 'executeWorkflow').mockResolvedValue({
      mode: 'node',
    });
  });

  it('copies productized routine metadata and schedule defaults from the selected template', async () => {
    await service.createWorkflow(
      'user-1',
      'org-1',
      {
        edges: [],
        metadata: {
          createdFrom: 'templates',
        },
        nodes: [],
        templateId: 'release-loop',
      } as never,
      'brand-1',
    );

    const createInput = vi.mocked(service.create).mock.calls[0]?.[0] as {
      brandId?: string;
      isScheduleEnabled?: boolean;
      metadata?: Record<string, unknown>;
      nodes?: Array<{ id: string; type: string }>;
      organization?: string;
      organizationId?: string;
      schedule?: string;
      status?: WorkflowStatus;
      timezone?: string;
      user?: string;
      userId?: string;
    };

    expect(createInput).toMatchObject({
      brandId: 'brand-1',
      isScheduleEnabled: true,
      metadata: {
        createdFrom: 'templates',
        productizedRoutine: {
          kind: 'productized-daily-routine',
          outputDestinations: expect.arrayContaining([
            expect.objectContaining({ key: 'releaseAssets' }),
          ]),
          parentIssue: 224,
          reviewDefaults: expect.objectContaining({
            requireApproval: true,
            reviewState: 'pending_approval',
          }),
          sourceIssue: 976,
          trackingTasks: expect.arrayContaining([
            expect.objectContaining({ key: 'review-release-assets' }),
          ]),
        },
        sourceTemplateId: 'release-loop',
        sourceType: 'seeded-template',
      },
      schedule: '0 9 * * *',
      status: WorkflowStatus.ACTIVE,
      timezone: 'UTC',
    });
    expect(createInput.organizationId).toBe('org-1');
    expect(createInput.userId).toBe('user-1');
    expect(createInput).not.toHaveProperty('organization');
    expect(createInput).not.toHaveProperty('user');
    expect(createInput.nodes?.map((node) => node.type)).toEqual(
      expect.arrayContaining(['workflowInput', 'genfeedAction', 'reviewGate']),
    );
  });

  it('keeps caller schedule overrides while preserving routine metadata', async () => {
    await service.createWorkflow('user-1', 'org-1', {
      edges: [],
      isScheduleEnabled: false,
      nodes: [],
      schedule: '30 10 * * *',
      templateId: 'daily-trend-loop',
      timezone: 'Europe/Malta',
    } as never);

    const createInput = vi.mocked(service.create).mock.calls[0]?.[0] as {
      isScheduleEnabled?: boolean;
      metadata?: Record<string, unknown>;
      schedule?: string;
      timezone?: string;
    };

    expect(createInput).toMatchObject({
      isScheduleEnabled: false,
      metadata: {
        productizedRoutine: expect.objectContaining({
          kind: 'productized-daily-routine',
          sourceIssue: 976,
        }),
        sourceTemplateId: 'daily-trend-loop',
      },
      schedule: '30 10 * * *',
      timezone: 'Europe/Malta',
    });
  });

  it('binds a created enabled schedule to the authenticated principal', async () => {
    await service.createWorkflow(
      'user-1',
      'org-1',
      {
        edges: [],
        isScheduleEnabled: true,
        nodes: [],
        schedule: '30 10 * * *',
      } as never,
      'brand-1',
      schedulePrincipal,
    );

    expect(vi.mocked(service.create).mock.calls[0]?.[0]).toMatchObject({
      scheduleInitiatingActor: expectedScheduleActor,
    });
  });

  it('binds template-defaulted schedules to the authenticated principal', async () => {
    await service.createWorkflow(
      'user-1',
      'org-1',
      { edges: [], nodes: [], templateId: 'release-loop' } as never,
      'brand-1',
      schedulePrincipal,
    );

    expect(vi.mocked(service.create).mock.calls[0]?.[0]).toMatchObject({
      isScheduleEnabled: true,
      scheduleInitiatingActor: expectedScheduleActor,
    });
  });

  it('never binds a disabled or absent schedule', async () => {
    await service.createWorkflow(
      'user-1',
      'org-1',
      {
        edges: [],
        isScheduleEnabled: false,
        nodes: [],
        schedule: '30 10 * * *',
      } as never,
      'brand-1',
      schedulePrincipal,
    );
    await service.createWorkflow(
      'user-1',
      'org-1',
      { edges: [], label: 'Manual', nodes: [] } as never,
      'brand-1',
      schedulePrincipal,
    );

    for (const call of vi.mocked(service.create).mock.calls) {
      expect(call[0]).not.toHaveProperty('scheduleInitiatingActor');
    }
  });

  it('leaves an enabled schedule unbound when no principal is supplied', async () => {
    await service.createWorkflow(
      'user-1',
      'org-1',
      {
        edges: [],
        isScheduleEnabled: true,
        nodes: [],
        schedule: '30 10 * * *',
      } as never,
      'brand-1',
    );

    expect(vi.mocked(service.create).mock.calls[0]?.[0]).not.toHaveProperty(
      'scheduleInitiatingActor',
    );
  });

  it('ignores an actor smuggled in request input', async () => {
    await service.createWorkflow(
      'user-1',
      'org-1',
      {
        config: { scheduleInitiatingActor: { userId: 'attacker' } },
        edges: [],
        isScheduleEnabled: true,
        metadata: { scheduleInitiatingActor: { userId: 'attacker' } },
        nodes: [],
        schedule: '30 10 * * *',
        scheduleInitiatingActor: {
          isApiKey: false,
          organizationId: 'org-1',
          scopes: [],
          userId: 'attacker',
        },
      } as never,
      'brand-1',
      schedulePrincipal,
    );

    expect(vi.mocked(service.create).mock.calls[0]?.[0]).toMatchObject({
      scheduleInitiatingActor: expectedScheduleActor,
    });
  });

  it('refuses to patch the actor through the generic update path', async () => {
    await expect(
      service.patch('workflow-1', {
        scheduleInitiatingActor: { userId: 'attacker' },
      }),
    ).rejects.toThrow('server-owned');
  });

  it('rejects a principal from another organization on create', async () => {
    await expect(
      service.createWorkflow(
        'user-1',
        'org-1',
        {
          edges: [],
          isScheduleEnabled: true,
          nodes: [],
          schedule: '30 10 * * *',
        } as never,
        'brand-1',
        { ...schedulePrincipal, organizationId: 'org-2' },
      ),
    ).rejects.toThrow();
    expect(service.create).not.toHaveBeenCalled();
  });

  it('drops non-column create fields while preserving persisted trigger data', async () => {
    await service.createWorkflow(
      'user-1',
      'org-1',
      {
        edges: [],
        isPublic: true,
        isTemplate: true,
        label: 'Browser Workflow',
        nodes: [],
        scheduledFor: new Date('2026-01-01T00:00:00.000Z'),
        sourceAsset: 'asset-1',
        templateId: 'custom-template',
        trigger: 'manual',
      } as never,
      'brand-1',
    );

    const createInput = vi.mocked(service.create).mock.calls[0]?.[0];

    expect(createInput).toMatchObject({
      brandId: 'brand-1',
      edges: [],
      label: 'Browser Workflow',
      nodes: [],
      organizationId: 'org-1',
      userId: 'user-1',
    });
    expect(createInput.isPublic).toBeUndefined();
    expect(createInput.isTemplate).toBeUndefined();
    expect(createInput).not.toHaveProperty('organization');
    expect(createInput.scheduledFor).toBeUndefined();
    expect(createInput.sourceAsset).toBeUndefined();
    expect(createInput.templateId).toBeUndefined();
    expect(createInput.trigger).toBe('manual');
    expect(createInput).not.toHaveProperty('user');
  });

  it('rejects workflow brands outside the authenticated organization', async () => {
    brandFindFirst.mockResolvedValue(null);

    await expect(
      service.createWorkflow('user-1', 'org-1', {
        brandId: 'foreign-brand',
        edges: [],
        nodes: [],
      } as never),
    ).rejects.toThrow('Brand is not available in this organization');

    expect(brandFindFirst).toHaveBeenCalledWith({
      select: { id: true },
      where: {
        id: 'foreign-brand',
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
    expect(service.create).not.toHaveBeenCalled();
  });

  it('skips initial manual execution when required inputs do not have defaults', async () => {
    await service.createWorkflow('user-1', 'org-1', {
      edges: [],
      inputVariables: [
        {
          key: 'titleText',
          label: 'Title text',
          required: true,
          type: 'text',
        },
      ],
      nodes: [],
      trigger: 'manual',
    } as never);

    expect(service.executeWorkflow).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('titleText'),
    );
  });

  it('passes default inputs to initial manual execution', async () => {
    await service.createWorkflow('user-1', 'org-1', {
      edges: [],
      inputVariables: [
        {
          defaultValue: 'My video title',
          key: 'titleText',
          label: 'Title text',
          required: true,
          type: 'text',
        },
      ],
      nodes: [],
      trigger: 'manual',
    } as never);

    expect(service.executeWorkflow).toHaveBeenCalledWith(
      'workflow-1',
      'user-1',
      'org-1',
      { titleText: 'My video title' },
    );
  });
});

describe('WorkflowsService executeWorkflow ModuleRef', () => {
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  it('runs a node workflow through ModuleRef WorkflowExecutorService', async () => {
    const executeManualWorkflow = vi.fn().mockResolvedValue({
      executionId: 'ex-1',
    });
    const moduleRef = {
      get: vi.fn((token: unknown) => {
        if (token === WorkflowExecutorService) {
          return { executeManualWorkflow };
        }
        return undefined;
      }),
    };
    const service = new WorkflowsService(
      { brand: { findFirst: vi.fn() } } as never,
      logger as never,
      moduleRef as never,
    );
    vi.spyOn(service, 'findOne').mockResolvedValue({
      id: 'wf-1',
      nodes: [{ id: 'n1', type: 'llm' }],
    } as never);

    await expect(
      service.executeWorkflow('wf-1', 'user-1', 'org-1', { title: 'x' }),
    ).resolves.toEqual({ executionId: 'ex-1', mode: 'node' });
    expect(executeManualWorkflow).toHaveBeenCalledWith(
      'wf-1',
      'user-1',
      'org-1',
      { title: 'x' },
      undefined,
      WorkflowExecutionTrigger.MANUAL,
    );
  });

  it('throws when ModuleRef cannot resolve the node executor', async () => {
    const service = new WorkflowsService(
      { brand: { findFirst: vi.fn() } } as never,
      logger as never,
      { get: vi.fn(() => undefined) } as never,
    );
    vi.spyOn(service, 'findOne').mockResolvedValue({
      id: 'wf-1',
      nodes: [{ id: 'n1', type: 'llm' }],
    } as never);

    await expect(
      service.executeWorkflow('wf-1', 'user-1', 'org-1'),
    ).rejects.toThrow(
      'Workflow executor service is not available - cannot execute node workflow',
    );
  });

  it('installs a system-catalog workflow through ModuleRef catalog', async () => {
    const install = vi.fn().mockResolvedValue({
      id: 'installed-1',
      label: 'Catalog',
      metadata: {},
    });
    const moduleRef = {
      get: vi.fn((token: unknown) => {
        if (token === SYSTEM_WORKFLOW_CATALOG) {
          return { install };
        }
        return undefined;
      }),
    };
    const service = new WorkflowsService(
      {
        brand: { findFirst: vi.fn().mockResolvedValue({ id: 'brand-1' }) },
      } as never,
      logger as never,
      moduleRef as never,
    );

    const created = await service.createWorkflow(
      'user-1',
      'org-1',
      {
        sourceType: 'system-catalog',
        templateId: 'release-loop',
      } as never,
      'brand-1',
    );

    expect(install).toHaveBeenCalledWith({
      brandId: 'brand-1',
      canonicalId: 'release-loop',
      organizationId: 'org-1',
      schedulePrincipal: undefined,
      userId: 'user-1',
    });
    expect(created.id).toBe('installed-1');
  });
});

describe('WorkflowsService system workflow guardrails', () => {
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
  const brandFindFirst = vi.fn();

  let service: WorkflowsService;

  beforeEach(() => {
    vi.clearAllMocks();
    brandFindFirst.mockResolvedValue({ id: 'brand-1' });
    service = new WorkflowsService(
      { brand: { findFirst: brandFindFirst } } as never,
      logger as never,
      emptyModuleRef as never,
    );
  });

  it('rejects mutable access to protected system workflows', async () => {
    vi.spyOn(service, 'findOwnedOrThrow').mockResolvedValue({
      metadata: {
        systemWorkflow: buildSystemWorkflowMetadata({
          canonicalId: 'daily-trends-digest',
          changeSummary: 'Initial daily digest version.',
          sourceIssue: 1011,
          version: 2,
        }),
      },
    } as never);

    await expect(
      service.findMutableOwnedOrThrow('workflow-1', {
        organizationId: 'org-1',
        userId: 'user-1',
      }),
    ).rejects.toThrow('System workflows are immutable');
  });

  it('rejects direct deletion of protected system workflows', async () => {
    const prisma = {
      workflow: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'system-workflow-1',
          isDeleted: false,
          metadata: {
            systemWorkflow: buildSystemWorkflowMetadata({
              canonicalId: 'daily-trends-digest',
              changeSummary: 'Initial daily digest version.',
              sourceIssue: 1011,
              version: 2,
            }),
          },
        }),
        update: vi.fn(),
      },
    };
    const workflowExecutionQueueService = {
      syncWorkflowScheduler: vi.fn(),
    };
    const guardedService = new WorkflowsService(
      prisma as never,
      logger as never,
      {
        get: vi.fn((token: unknown) =>
          token === WorkflowExecutionQueueService
            ? workflowExecutionQueueService
            : undefined,
        ),
      } as never,
    );

    await expect(guardedService.remove('system-workflow-1')).rejects.toThrow(
      'System workflows are immutable',
    );

    expect(prisma.workflow.update).not.toHaveBeenCalled();
    expect(
      workflowExecutionQueueService.syncWorkflowScheduler,
    ).not.toHaveBeenCalled();
  });

  it('duplicates protected system workflows as editable user drafts', async () => {
    vi.spyOn(service, 'findVisibleOrThrow').mockResolvedValue({
      edges: [],
      id: 'system-workflow-1',
      inputVariables: [],
      isScheduleEnabled: true,
      label: 'Daily Trends Digest',
      lockedNodeIds: ['system-node'],
      metadata: {
        sourceTemplateId: 'daily-trends-digest',
        sourceType: 'seeded-template',
        systemWorkflow: buildSystemWorkflowMetadata({
          canonicalId: 'daily-trends-digest',
          changeSummary: 'Initial daily digest version.',
          sourceIssue: 1011,
          version: 2,
        }),
      },
      nodes: [],
      organizationId: 'org-1',
      brandId: 'source-brand',
      schedule: '0 7 * * *',
      userId: 'owner-user',
    } as never);
    vi.spyOn(service, 'create').mockResolvedValue({
      id: 'copy-workflow-1',
      label: 'Daily Trends Digest (Copy)',
      metadata: {},
      nodes: [],
    } as never);

    await service.cloneWorkflow(
      'system-workflow-1',
      'user-1',
      'org-1',
      'target-brand',
    );

    const createInput = vi.mocked(service.create).mock.calls[0]?.[0] as {
      brandId?: string;
      isScheduleEnabled?: boolean;
      label?: string;
      lockedNodeIds?: string[];
      metadata?: Record<string, unknown>;
      schedule?: string;
      status?: WorkflowStatus;
    };

    expect(createInput).toMatchObject({
      brandId: 'target-brand',
      isScheduleEnabled: false,
      label: 'Daily Trends Digest (Copy)',
      lockedNodeIds: [],
      status: WorkflowStatus.DRAFT,
    });
    expect(createInput.schedule).toBeUndefined();
    expect(createInput.metadata?.systemWorkflow).toBeUndefined();
    expect(createInput.metadata?.duplicatedFromSystemWorkflow).toEqual(
      expect.objectContaining({
        canonicalId: 'daily-trends-digest',
        currentSystemWorkflowChangeSummary: 'Initial daily digest version.',
        currentSystemWorkflowVersion: 2,
        credentialPolicy: 'tenant-connected-account',
        sourceWorkflowChangeSummary: 'Initial daily digest version.',
        sourceWorkflowId: 'system-workflow-1',
        sourceWorkflowVersion: 2,
        upgradeEligible: false,
        upgradePolicy: 'manual',
        upgradeStatus: 'current',
      }),
    );
  });

  it('duplicates editable workflows into the target brand without carrying source ownership state', async () => {
    vi.spyOn(service, 'findVisibleOrThrow').mockResolvedValue({
      brandId: 'source-brand',
      edges: [],
      edgeStyle: 'straight',
      executionCount: 3,
      id: 'workflow-1',
      inputVariables: [],
      isScheduleEnabled: true,
      label: 'Launch Workflow',
      lockedNodeIds: ['review-node'],
      metadata: { createdFrom: 'user' },
      nodes: [],
      organizationId: 'org-1',
      schedule: '0 9 * * *',
      userId: 'owner-user',
    } as never);
    vi.spyOn(service, 'create').mockResolvedValue({
      id: 'copy-workflow-1',
      label: 'Launch Workflow (Copy)',
      metadata: {},
      nodes: [],
    } as never);

    await service.cloneWorkflow('workflow-1', 'user-1', 'org-1', 'brand-2');

    const createInput = vi.mocked(service.create).mock.calls[0]?.[0];

    expect(createInput).toMatchObject({
      brandId: 'brand-2',
      defaultRecurringBrandId: 'brand-2',
      edgeStyle: 'straight',
      executionCount: 0,
      isScheduleEnabled: true,
      label: 'Launch Workflow (Copy)',
      lockedNodeIds: ['review-node'],
      organizationId: 'org-1',
      progress: 0,
      schedule: '0 9 * * *',
      status: WorkflowStatus.DRAFT,
      userId: 'user-1',
    });
    expect(createInput).not.toHaveProperty('id');
    expect(createInput).not.toHaveProperty('organization');
    expect(createInput).not.toHaveProperty('user');
  });

  it('prefers an explicit body brandId over the session brand when cloning via create', async () => {
    vi.spyOn(service, 'cloneWorkflow').mockResolvedValue({} as never);

    await service.createWorkflow(
      'user-1',
      'org-1',
      {
        brandId: 'body-brand',
        edges: [],
        nodes: [],
        sourceWorkflowId: 'workflow-1',
      } as never,
      'session-brand',
    );

    expect(service.cloneWorkflow).toHaveBeenCalledWith(
      'workflow-1',
      'user-1',
      'org-1',
      'body-brand',
      'session-brand',
      undefined,
    );
  });

  it('does not fall back to the session brand when cloning via create without a body brandId (#4664)', async () => {
    // The session brand must never be applied at this call site: doing so
    // would collapse "no explicit brandId" into the session brand before
    // cloneWorkflow's own source-brand fallback ever runs, silently moving
    // every duplicate off its source brand.
    vi.spyOn(service, 'cloneWorkflow').mockResolvedValue({} as never);

    await service.createWorkflow(
      'user-1',
      'org-1',
      {
        edges: [],
        nodes: [],
        sourceWorkflowId: 'workflow-1',
      } as never,
      'session-brand',
    );

    expect(service.cloneWorkflow).toHaveBeenCalledWith(
      'workflow-1',
      'user-1',
      'org-1',
      undefined,
      'session-brand',
      undefined,
    );
  });

  it('lands a create-with-sourceWorkflowId clone on the source brand, not the session brand (#4664)', async () => {
    vi.spyOn(service, 'findVisibleOrThrow').mockResolvedValue({
      brandId: 'source-brand',
      edges: [],
      id: 'workflow-1',
      inputVariables: [],
      label: 'Launch Workflow',
      lockedNodeIds: [],
      metadata: {},
      nodes: [],
      organizationId: 'org-1',
      userId: 'owner-user',
    } as never);
    vi.spyOn(service, 'create').mockResolvedValue({
      id: 'copy-workflow-1',
      label: 'Launch Workflow (Copy)',
      metadata: {},
      nodes: [],
    } as never);

    await service.createWorkflow(
      'user-1',
      'org-1',
      {
        edges: [],
        nodes: [],
        sourceWorkflowId: 'workflow-1',
      } as never,
      'session-brand',
    );

    const createInput = vi.mocked(service.create).mock.calls[0]?.[0] as {
      brandId?: string;
    };
    expect(createInput.brandId).toBe('source-brand');
    expect(brandFindFirst).toHaveBeenCalledWith({
      select: { id: true },
      where: expect.objectContaining({ id: 'source-brand' }),
    });
  });

  it('binds a cloned enabled schedule to the cloning principal, not the source owner', async () => {
    vi.spyOn(service, 'findVisibleOrThrow').mockResolvedValue({
      brandId: 'source-brand',
      edges: [],
      id: 'workflow-1',
      inputVariables: [],
      isScheduleEnabled: true,
      label: 'Launch Workflow',
      lockedNodeIds: [],
      metadata: {},
      nodes: [],
      organizationId: 'org-1',
      schedule: '0 9 * * *',
      scheduleInitiatingActor: { userId: 'owner-user' },
      userId: 'owner-user',
    } as never);
    vi.spyOn(service, 'create').mockResolvedValue({
      id: 'copy-workflow-1',
      metadata: {},
      nodes: [],
    } as never);

    await service.cloneWorkflow(
      'workflow-1',
      'user-1',
      'org-1',
      undefined,
      undefined,
      schedulePrincipal,
    );

    expect(vi.mocked(service.create).mock.calls[0]?.[0]).toMatchObject({
      scheduleInitiatingActor: expectedScheduleActor,
    });
  });

  it('does not carry the source actor onto a clone made without a principal', async () => {
    vi.spyOn(service, 'findVisibleOrThrow').mockResolvedValue({
      brandId: 'source-brand',
      edges: [],
      id: 'workflow-1',
      inputVariables: [],
      isScheduleEnabled: true,
      label: 'Launch Workflow',
      lockedNodeIds: [],
      metadata: {},
      nodes: [],
      organizationId: 'org-1',
      schedule: '0 9 * * *',
      scheduleInitiatingActor: { userId: 'owner-user' },
      userId: 'owner-user',
    } as never);
    vi.spyOn(service, 'create').mockResolvedValue({
      id: 'copy-workflow-1',
      metadata: {},
      nodes: [],
    } as never);

    await service.cloneWorkflow('workflow-1', 'user-1', 'org-1');

    expect(vi.mocked(service.create).mock.calls[0]?.[0]).not.toHaveProperty(
      'scheduleInitiatingActor',
    );
  });

  it('rejects clone target brands outside the authenticated organization', async () => {
    vi.spyOn(service, 'findVisibleOrThrow').mockResolvedValue({
      brandId: 'source-brand',
      edges: [],
      id: 'workflow-1',
      inputVariables: [],
      label: 'Launch Workflow',
      nodes: [],
    } as never);
    vi.spyOn(service, 'create').mockResolvedValue({} as never);
    brandFindFirst.mockResolvedValue(null);

    await expect(
      service.cloneWorkflow('workflow-1', 'user-1', 'org-1', 'foreign-brand'),
    ).rejects.toThrow('Brand is not available in this organization');

    expect(brandFindFirst).toHaveBeenCalledWith({
      select: { id: true },
      where: {
        id: 'foreign-brand',
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
    expect(service.create).not.toHaveBeenCalled();
  });

  it('falls back to the caller brand when the source workflow brand is soft-deleted or out of org (#4664)', async () => {
    vi.spyOn(service, 'findVisibleOrThrow').mockResolvedValue({
      brandId: 'gone-brand',
      defaultRecurringBrandId: 'gone-brand',
      edges: [],
      id: 'workflow-1',
      inputVariables: [],
      label: 'Launch Workflow',
      lockedNodeIds: [],
      metadata: {},
      nodes: [],
      organizationId: 'org-1',
      userId: 'owner-user',
    } as never);
    vi.spyOn(service, 'create').mockResolvedValue({
      id: 'copy-workflow-1',
      label: 'Launch Workflow (Copy)',
      metadata: {},
      nodes: [],
    } as never);
    brandFindFirst.mockImplementation(
      async ({ where }: { where: { id: string } }) =>
        where.id === 'gone-brand' ? null : { id: where.id },
    );

    await service.cloneWorkflow(
      'workflow-1',
      'user-1',
      'org-1',
      undefined,
      'fallback-brand',
    );

    const createInput = vi.mocked(service.create).mock.calls[0]?.[0] as {
      brandId?: string;
      defaultRecurringBrandId?: string;
    };
    expect(createInput.brandId).toBe('fallback-brand');
    expect(createInput.defaultRecurringBrandId).toBe('fallback-brand');
  });

  it('still rejects an explicit invalid target brand even when a fallback brand is available', async () => {
    vi.spyOn(service, 'findVisibleOrThrow').mockResolvedValue({
      brandId: 'source-brand',
      edges: [],
      id: 'workflow-1',
      inputVariables: [],
      label: 'Launch Workflow',
      nodes: [],
    } as never);
    vi.spyOn(service, 'create').mockResolvedValue({} as never);
    brandFindFirst.mockResolvedValue(null);

    await expect(
      service.cloneWorkflow(
        'workflow-1',
        'user-1',
        'org-1',
        'foreign-brand',
        'fallback-brand',
      ),
    ).rejects.toThrow('Brand is not available in this organization');

    expect(service.create).not.toHaveBeenCalled();
  });
});

describe('WorkflowsService.publishToMarketplace', () => {
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  let service: WorkflowsService;

  beforeEach(() => {
    vi.clearAllMocks();
    // No marketplaceApiClient wired (it's @Optional()) — verifies the guard +
    // patch path runs standalone without requiring the marketplace client.
    service = new WorkflowsService(
      {} as never,
      logger as never,
      emptyModuleRef as never,
    );
  });

  it('guards ownership, flips isPublic/isTemplate, and returns the updated entity', async () => {
    vi.spyOn(service, 'findMutableOwnedOrThrow').mockResolvedValue({
      edges: [],
      name: 'My Workflow',
      nodes: [],
    } as never);
    vi.spyOn(service, 'patch').mockResolvedValue({
      id: 'workflow-1',
      isPublic: true,
      isTemplate: true,
      name: 'My Workflow',
    } as never);

    const result = await service.publishToMarketplace(
      'workflow-1',
      'user-1',
      'org-1',
    );

    expect(service.findMutableOwnedOrThrow).toHaveBeenCalledWith('workflow-1', {
      organizationId: 'org-1',
      userId: 'user-1',
    });
    expect(service.patch).toHaveBeenCalledWith('workflow-1', {
      isPublic: true,
      isTemplate: true,
    });
    expect(result).toBeInstanceOf(WorkflowEntity);
    expect(result.id).toBe('workflow-1');
  });
});

describe('WorkflowsService.publishToMarketplace listing payload', () => {
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  it('publishes the input variables, description, icon and category with the graph', async () => {
    const createListing = vi.fn().mockResolvedValue({ id: 'listing-1' });
    const marketplace = {
      createListing,
      getSellerProfile: vi.fn().mockResolvedValue({ id: 'seller-1' }),
      submitForReview: vi.fn().mockResolvedValue(undefined),
    };
    const service = new WorkflowsService(
      {} as never,
      logger as never,
      {
        get: vi.fn((token: unknown) =>
          token === MarketplaceApiClient ? marketplace : undefined,
        ),
      } as never,
    );
    const inputVariables = [
      {
        key: 'startImage',
        label: 'Start image',
        required: true,
        type: 'image',
      },
    ];
    vi.spyOn(service, 'findMutableOwnedOrThrow').mockResolvedValue({
      description: 'Animate a still',
      edges: [],
      inputVariables,
      label: 'Image to video',
      metadata: { category: 'video', icon: 'film' },
      nodes: [{ id: 'n1', type: 'ai-generate-video' }],
    } as never);
    vi.spyOn(service, 'patch').mockResolvedValue({ id: 'workflow-1' } as never);

    await service.publishToMarketplace(
      'workflow-1',
      'user-1',
      'org-1',
      'Bearer seller',
    );

    expect(createListing.mock.calls[0][1].downloadData).toEqual({
      category: 'video',
      description: 'Animate a still',
      edges: [],
      icon: 'film',
      inputVariables,
      name: 'Image to video',
      nodes: [{ id: 'n1', type: 'ai-generate-video' }],
      version: 1,
    });
  });
});

describe('WorkflowsService versioned edge style patches', () => {
  it.each([
    { patch: { edgeStyle: 'smoothstep' }, expected: 'smoothstep' },
    { patch: { edges: [] }, expected: 'straight' },
  ])(
    'persists the current edge style when patching $patch',
    async ({ patch, expected }) => {
      const graph = {
        edgeStyle: expected,
        edges: [],
        nodes: [],
        lockedNodeIds: [],
      };
      const workflowVersionCreate = vi
        .fn()
        .mockResolvedValue({ id: 'version-2' });
      const updateMany = vi.fn().mockResolvedValue({ count: 1 });
      const findFirstOrThrow = vi.fn();
      const transaction = {
        workflowVersion: { create: workflowVersionCreate },
        workflow: {
          updateMany,
          findFirstOrThrow: findFirstOrThrow.mockResolvedValue({
            id: 'workflow-1',
            currentVersion: {
              id: 'version-2',
              version: 2,
              graph,
              inputSchema: [],
            },
          }),
        },
      };
      const prisma = {
        $transaction: vi.fn(
          async (callback: (tx: typeof transaction) => Promise<unknown>) =>
            callback(transaction),
        ),
      };
      const service = new WorkflowsService(
        prisma as unknown as ConstructorParameters<typeof WorkflowsService>[0],
        {
          log: vi.fn(),
          debug: vi.fn(),
          warn: vi.fn(),
          error: vi.fn(),
        } as unknown as ConstructorParameters<typeof WorkflowsService>[1],
        emptyModuleRef as unknown as ConstructorParameters<
          typeof WorkflowsService
        >[2],
      );
      vi.spyOn(service, 'findOne').mockResolvedValue(
        Object.assign(new WorkflowEntity({}), {
          id: 'workflow-1',
          organizationId: 'org-1',
          userId: 'user-1',
          versionId: 'version-1',
          version: 1,
          edgeStyle: 'straight',
          edges: [],
          nodes: [],
          lockedNodeIds: [],
          inputVariables: [],
        }),
      );
      const result = await service.patch('workflow-1', patch);
      expect(workflowVersionCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          graph: expect.objectContaining({ edgeStyle: expected }),
        }),
      });
      expect(updateMany).toHaveBeenCalledWith({
        data: { currentVersionId: 'version-2', platformSeedKey: null },
        where: {
          currentVersionId: 'version-1',
          id: 'workflow-1',
          isDeleted: false,
          organizationId: 'org-1',
        },
      });
      expect(findFirstOrThrow).toHaveBeenCalledWith({
        include: { currentVersion: true },
        where: { id: 'workflow-1', isDeleted: false, organizationId: 'org-1' },
      });
      expect(result).toHaveProperty('edgeStyle', expected);
    },
  );
});

describe('WorkflowsService.findMostUsed', () => {
  function versionedRow(id: string, executionCount: number) {
    return {
      currentVersion: {
        graph: { edges: [], nodes: [] },
        id: `${id}-version`,
        inputSchema: [],
        version: 1,
      },
      executionCount,
      id,
      lastExecutedAt: new Date('2026-09-01T00:00:00.000Z'),
      organizationId: 'org-1',
    };
  }

  function buildService(findMany: ReturnType<typeof vi.fn>) {
    return new WorkflowsService(
      { workflow: { findMany } } as never,
      {
        debug: vi.fn(),
        error: vi.fn(),
        log: vi.fn(),
        warn: vi.fn(),
      } as never,
      emptyModuleRef as never,
    );
  }

  it('reads only run, non-deleted, non-system workflows of the caller org by usage', async () => {
    const findMany = vi.fn().mockResolvedValue([]);

    await buildService(findMany).findMostUsed('org-1', 5);

    expect(findMany).toHaveBeenCalledWith({
      include: { currentVersion: true },
      orderBy: [
        { executionCount: 'desc' },
        { lastExecutedAt: { nulls: 'last', sort: 'desc' } },
      ],
      take: 5,
      where: {
        ...EXCLUDE_SYSTEM_WORKFLOW,
        executionCount: { gt: 0 },
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
  });

  it('applies the requested limit', async () => {
    const findMany = vi.fn().mockResolvedValue([]);

    await buildService(findMany).findMostUsed('org-1', 12);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 12 }),
    );
  });

  it('returns the rows in database order with their usage fields', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([
        versionedRow('workflow-busy', 40),
        versionedRow('workflow-quiet', 3),
      ]);

    const result = await buildService(findMany).findMostUsed('org-1', 5);

    expect(result.map((workflow) => workflow.id)).toEqual([
      'workflow-busy',
      'workflow-quiet',
    ]);
    expect(result[0]).toMatchObject({
      executionCount: 40,
      lastExecutedAt: new Date('2026-09-01T00:00:00.000Z'),
      nodes: [],
      versionId: 'workflow-busy-version',
    });
  });

  it('returns an empty list when nothing has run', async () => {
    const findMany = vi.fn().mockResolvedValue([]);

    await expect(
      buildService(findMany).findMostUsed('org-1', 5),
    ).resolves.toEqual([]);
  });
});

describe('WorkflowsService featured workflow use (#5511)', () => {
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
  const brandFindFirst = vi.fn();
  const featuredWorkflowsService = { findFeatured: vi.fn() };
  const moduleRef = {
    get: vi.fn((token: unknown) =>
      token === FeaturedWorkflowsService ? featuredWorkflowsService : undefined,
    ),
  };
  const featured = {
    description: 'Thread from a founder note',
    edgeStyle: 'smoothstep',
    edges: [{ id: 'e-1', source: 'n-1', target: 'n-2' }],
    featuredRank: 1,
    id: 'wf-source',
    inputVariables: [
      { key: 'topic', label: 'Topic', required: true, type: 'text' },
    ],
    label: 'Founder X thread',
    nodes: [
      {
        data: { config: { actionId: 'postGen', brandId: '' }, label: 'Draft' },
        id: 'n-1',
        position: { x: 0, y: 0 },
        type: 'genfeedAction',
      },
    ],
    thumbnail: 'https://cdn.example/thumb.png',
  };

  let service: WorkflowsService;

  beforeEach(() => {
    vi.clearAllMocks();
    brandFindFirst.mockResolvedValue({ id: 'caller-brand' });
    featuredWorkflowsService.findFeatured.mockResolvedValue(featured);
    service = new WorkflowsService(
      { brand: { findFirst: brandFindFirst } } as never,
      logger as never,
      moduleRef as never,
    );
    vi.spyOn(service, 'create').mockResolvedValue({
      id: 'wf-copy',
      label: 'Founder X thread',
      nodes: [],
    } as never);
  });

  it("copies only the Featured projection into the caller's organization, user and brand", async () => {
    const cloneWorkflow = vi.spyOn(service, 'cloneWorkflow');

    await service.createWorkflow(
      'caller-user',
      'caller-org',
      {
        sourceType: 'featured-workflow',
        sourceWorkflowId: 'wf-source',
      } as never,
      'caller-brand',
    );

    expect(featuredWorkflowsService.findFeatured).toHaveBeenCalledWith(
      'wf-source',
    );
    // The tenant clone path would load the source by the caller's org.
    expect(cloneWorkflow).not.toHaveBeenCalled();
    expect(brandFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'caller-brand',
          isDeleted: false,
          organizationId: 'caller-org',
        }),
      }),
    );

    const createInput = vi.mocked(service.create).mock
      .calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(createInput).toEqual({
      brandId: 'caller-brand',
      config: {},
      description: 'Thread from a founder note',
      edgeStyle: 'smoothstep',
      edges: featured.edges,
      executionCount: 0,
      inputVariables: featured.inputVariables,
      label: 'Founder X thread',
      metadata: {
        sourceFeaturedWorkflowId: 'wf-source',
        sourceType: 'featured-workflow',
      },
      nodes: featured.nodes,
      organizationId: 'caller-org',
      progress: 0,
      status: WorkflowStatus.DRAFT,
      thumbnail: 'https://cdn.example/thumb.png',
      userId: 'caller-user',
    });
  });

  it('refuses a workflow that is not pinned', async () => {
    featuredWorkflowsService.findFeatured.mockRejectedValue(
      new NotFoundException('Featured workflow', 'wf-other'),
    );

    await expect(
      service.createWorkflow('caller-user', 'caller-org', {
        sourceType: 'featured-workflow',
        sourceWorkflowId: 'wf-other',
      } as never),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(service.create).not.toHaveBeenCalled();
  });

  it('refuses a brand outside the caller organization', async () => {
    brandFindFirst.mockResolvedValue(null);

    await expect(
      service.createWorkflow('caller-user', 'caller-org', {
        brandId: 'foreign-brand',
        sourceType: 'featured-workflow',
        sourceWorkflowId: 'wf-source',
      } as never),
    ).rejects.toThrow('Brand is not available in this organization');
    expect(service.create).not.toHaveBeenCalled();
  });

  it('requires the source workflow id', async () => {
    await expect(
      service.createWorkflow('caller-user', 'caller-org', {
        label: 'x',
        sourceType: 'featured-workflow',
      } as never),
    ).rejects.toThrow('sourceWorkflowId is required');
  });
});
