import { randomUUID } from 'node:crypto';
import { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { WorkflowCrudController } from '@api/collections/workflows/controllers/workflow-crud.controller';
import { WorkflowExecutionController } from '@api/collections/workflows/controllers/workflow-execution.controller';
import { SystemWorkflowCatalogService } from '@api/collections/workflows/services/system-workflow-catalog.service';
import { WorkflowEngineAdapterService } from '@api/collections/workflows/services/workflow-engine-adapter.service';
import { WorkflowEngineExecutorRegistryService } from '@api/collections/workflows/services/workflow-engine-executor-registry.service';
import { WorkflowExecutionAuthorizationService } from '@api/collections/workflows/services/workflow-execution-authorization.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import { WorkflowRunControlService } from '@api/collections/workflows/services/workflow-run-control.service';
import { WorkflowSchedulerService } from '@api/collections/workflows/services/workflow-scheduler.service';
import { WorkflowTrendPublishExecutorRegistrarService } from '@api/collections/workflows/services/workflow-trend-publish-executor-registrar.service';
import { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import { listInstallableSystemWorkflowCatalog } from '@api/collections/workflows/system-workflow-catalog';
import {
  type RunSystemWorkflowInput,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import { listFeedRecords } from '@api/collections/workflows/utils/catalog-child-feed.util';
import { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';
import { buildWorkflowVersionDefinition } from '@api/collections/workflows/workflow-version-definition';
import {
  SYSTEM_WORKFLOW_CATALOG,
  WORKFLOW_ENGINE_ADAPTER,
  WORKFLOW_EXECUTOR,
} from '@api/collections/workflows/workflows.tokens';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantContextInterceptor } from '@api/helpers/interceptors/tenant-context/tenant-context.interceptor';
import { AgentScopeContextService } from '@api/index';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { CacheService } from '@api/services/cache/cache.service';
import { WorkflowEventWebhookService } from '@api/services/webhook-client/workflow-event-webhook.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { createMockConfigService } from '@api-test/mocks/external-services.mocks';
import {
  createGenfeedActionNode,
  getActionDefinition,
} from '@genfeedai/actions';
import { toPrismaJson } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import type { INestApplication } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { CronReviewGateTimeoutService } from '@workers/crons/review-gate/cron.review-gate-timeout.service';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { assertIsolatedDatabaseUrl } from '../../scripts/assert-isolated-db-url';

const databaseUrl = assertIsolatedDatabaseUrl();
const fixtureId = randomUUID();
const userId = `admission-user-${fixtureId}`;
const organizationId = `admission-org-${fixtureId}`;
const user = { id: userId, userId, organizationId, brandId: '' };
const REFUSAL_TITLE = 'Step not allowed';

const logger = createMockLogger();
const queuedSystemRuns: RunSystemWorkflowInput[] = [];
const queue = {
  queueSystemWorkflow: vi.fn(async (input: RunSystemWorkflowInput) => {
    queuedSystemRuns.push(input);
    return input.canonicalId;
  }),
  syncWorkflowScheduler: vi.fn(async () => undefined),
};

/** The smallest value that satisfies an action's output contract. */
function sample(schema: unknown, key = ''): unknown {
  const node = (schema ?? {}) as {
    anyOf?: { type?: string }[];
    const?: unknown;
    enum?: unknown[];
    oneOf?: unknown[];
    properties?: Record<string, unknown>;
    required?: string[];
    type?: string;
  };
  if (node.const !== undefined) return node.const;
  if (node.enum) return node.enum[0];
  if (node.oneOf) return sample(node.oneOf[0], key);
  if (node.anyOf?.some((option) => option.type === 'null')) return null;
  if (node.anyOf) return sample(node.anyOf[0], key);
  if (node.type === 'array') return [];
  if (node.type === 'boolean') return true;
  if (node.type === 'integer' || node.type === 'number') return 0;
  if (node.type === 'string') {
    return ['organizationId', 'orgId'].includes(key)
      ? organizationId
      : 'sample';
  }
  return Object.fromEntries(
    (node.required ?? []).map((name) => [
      name,
      sample(node.properties?.[name], name),
    ]),
  );
}

/** A discovery stub returns one record, so every catalog fan-out has work. */
function stubOutput(actionId: string): unknown {
  const schema = getActionDefinition(actionId)?.outputSchema as
    | { properties?: Record<string, { items?: unknown }> }
    | undefined;
  const output = sample(schema) as Record<string, unknown>;
  for (const { handle } of listFeedRecords(actionId)) {
    output[handle] =
      handle === 'baseInput'
        ? { organizationId }
        : [sample(schema?.properties?.[handle]?.items ?? { type: 'object' })];
  }
  return output;
}

const cached = new Map<string, unknown>();

/** Every action any installable catalog graph uses, minus the runner's own. */
const catalogConfigs = listInstallableSystemWorkflowCatalog().flatMap((entry) =>
  (entry.nodes ?? []).map(
    (node) =>
      (node.data?.config ?? {}) as {
        actionId?: string;
        parameters?: { childWorkflowId?: string };
      },
  ),
);
const catalogActionIds = [
  ...new Set(
    catalogConfigs.flatMap(({ actionId }) => (actionId ? [actionId] : [])),
  ),
];
const catalogChildIds = new Set(
  catalogConfigs.flatMap(({ parameters }) => parameters?.childWorkflowId ?? []),
);
/** Run inputs some catalog workflows require from the person starting them. */
const inputValues = {
  credentialId: 'credential',
  operationId: 'operation',
  postId: 'post',
  query: 'query',
  scopeKey: 'scope',
  sourceId: 'source',
};

function actionNode(
  actionId: string,
  parameters: Record<string, unknown> = {},
) {
  return createGenfeedActionNode({
    actionId,
    id: 'act',
    inputVariableKeys: [],
    parameters,
    position: { x: 0, y: 0 },
  });
}

const forbiddenNodes = [
  [
    'a sweep discovery step',
    actionNode('review-gate.timeout.discover'),
    'Action review-gate.timeout.discover is not available in this workflow',
  ],
  [
    'a sweep resolution step',
    actionNode('review-gate.timeout.resolve', {
      request: { organizationId: 'another-organization' },
    }),
    'Action review-gate.timeout.resolve is not available in this workflow',
  ],
  [
    'a child run of a system workflow',
    actionNode('workflow.run-child', {
      childWorkflowId: 'review-gate.timeout.resolve',
    }),
    'Action workflow.run-child cannot start workflow review-gate.timeout.resolve',
  ],
  [
    'a fan-out into a system workflow',
    actionNode('workflow.for-each', {
      childWorkflowId: 'review-gate.timeout.resolve',
      itemInputKey: 'request',
    }),
    'Action workflow.for-each cannot start workflow review-gate.timeout.resolve',
  ],
] as const;

const discoveryAction = 'campaign.dispatch.discover';
const childId = 'campaign.reply.process-pending-targets';
const authoredRecord = { campaignId: 'authored', organizationId };

function fanOut(parameters: Record<string, unknown>) {
  return createGenfeedActionNode({
    actionId: 'workflow.for-each',
    id: 'fan-out',
    inputVariableKeys: [],
    parameters: {
      childWorkflowId: childId,
      itemInputKey: 'request',
      mode: 'scheduled',
      ...parameters,
    },
    position: { x: 0, y: 0 },
  });
}

const unrecordedStarts = [
  ['authored records', [fanOut({ items: [authoredRecord] })], [], []],
  [
    'records locked into the discovery step',
    [
      {
        ...actionNode(discoveryAction),
        cachedOutput: { dmItems: [], replyItems: [authoredRecord] },
      },
      fanOut({}),
    ],
    [
      {
        id: 'items',
        source: 'act',
        sourceHandle: 'replyItems',
        target: 'fan-out',
        targetHandle: 'items',
      },
    ],
    ['act'],
  ],
] as const;

const gateNode = {
  data: {
    config: { autoApproveIfNoResponse: true, timeoutHours: 1 },
    label: 'Review',
  },
  id: 'gate',
  position: { x: 0, y: 0 },
  type: 'reviewGate',
};

describe('system action admission over HTTP (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let runner: SystemWorkflowRunnerService;
  let sweep: CronReviewGateTimeoutService;

  const post = (path: string, body: object) =>
    request(app.getHttpServer()).post(path).send(body);

  async function createWorkflow(body: object): Promise<string> {
    const response = await post('/workflows', body);
    expect(response.body, JSON.stringify(response.body)).toHaveProperty(
      'data.id',
    );
    return response.body.data.id;
  }

  async function execute(workflowId: string) {
    const response = await post(`/workflows/${workflowId}/execute`, {
      inputValues,
    });
    expect(response.status, JSON.stringify(response.body)).toBeLessThan(300);
    return prisma.workflowExecution.findFirstOrThrow({
      orderBy: { createdAt: 'desc' },
      where: { isDeleted: false, organizationId, workflowId },
    });
  }

  beforeAll(async () => {
    prisma = new PrismaService(
      asConfigService({
        ...createMockConfigService({
          DATABASE_URL: databaseUrl,
          GENFEED_CLOUD: 'true',
        }),
        isProduction: false,
      }),
    );
    await prisma.$connect();
    await prisma.user.create({ data: { id: userId, handle: userId } });
    await prisma.organization.create({
      data: {
        id: organizationId,
        label: organizationId,
        slug: organizationId,
        userId,
      },
    });
    // The sweep resumes a paused run only for a member who is still active.
    const brand = await prisma.brand.create({
      data: {
        id: `admission-brand-${fixtureId}`,
        label: 'Admission',
        organizationId,
        slug: `admission-brand-${fixtureId}`,
        userId,
      },
    });
    const role = await prisma.role.upsert({
      create: { key: 'owner', label: 'Owner' },
      update: {},
      where: { key: 'owner' },
    });
    await prisma.member.create({
      data: {
        currentBrandId: brand.id,
        organizationId,
        roleId: role.id,
        userId,
      },
    });

    const testingModule = await Test.createTestingModule({
      controllers: [WorkflowExecutionController, WorkflowCrudController],
      providers: [
        { provide: PrismaService, useValue: prisma },
        { provide: LoggerService, useValue: logger },
        { provide: APP_INTERCEPTOR, useClass: TenantContextInterceptor },
        { provide: WorkflowExecutionQueueService, useValue: queue },
        {
          provide: WorkflowEngineExecutorRegistryService,
          useValue: { register: vi.fn() },
        },
        {
          provide: WorkflowTrendPublishExecutorRegistrarService,
          useValue: {
            applyScheduledDigestCharge: vi.fn(async () => undefined),
            register: vi.fn(),
          },
        },
        {
          provide: OrganizationModuleAccessService,
          useValue: { assertAccess: vi.fn(async () => undefined) },
        },
        {
          provide: WorkflowEventWebhookService,
          useValue: { emitExecutionOutcome: vi.fn(async () => undefined) },
        },
        {
          provide: ActivityRecorderService,
          useValue: {
            afterCommit: vi.fn(async () => undefined),
            recordInTransaction: vi.fn(async () => ({})),
          },
        },
        { provide: AgentStrategiesService, useValue: {} },
        { provide: AgentStrategySpendService, useValue: {} },
        {
          provide: CreditsUtilsService,
          useValue: { releaseAgentRoundHolds: async () => undefined },
        },
        {
          provide: CacheService,
          useValue: {
            get: async (key: string) => cached.get(key) ?? null,
            set: async (key: string, value: unknown) => {
              cached.set(key, value);
              return true;
            },
          },
        },
        { provide: AgentScopeContextService, useValue: {} },
        { provide: WorkflowRunControlService, useValue: {} },
        { provide: WorkflowSchedulerService, useValue: {} },
        WorkflowEngineAdapterService,
        WorkflowExecutionAuthorizationService,
        WorkflowExecutionsService,
        WorkflowExecutorService,
        WorkflowsService,
        SystemWorkflowCatalogService,
        SystemWorkflowRunnerService,
        {
          provide: SYSTEM_WORKFLOW_CATALOG,
          useExisting: SystemWorkflowCatalogService,
        },
        {
          provide: WORKFLOW_ENGINE_ADAPTER,
          useExisting: WorkflowEngineAdapterService,
        },
        { provide: WORKFLOW_EXECUTOR, useExisting: WorkflowExecutorService },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = testingModule.createNestApplication();
    app.use(
      (
        incoming: Request & { user?: typeof user },
        _response: Response,
        next: NextFunction,
      ) => {
        incoming.user = user;
        next();
      },
    );
    await app.init();

    runner = app.get(SystemWorkflowRunnerService);
    sweep = new CronReviewGateTimeoutService(
      app.get(WorkflowExecutorService),
      runner,
      app.get(WorkflowExecutionQueueService),
    );
    sweep.onModuleInit();
    const adapter = app.get(WorkflowEngineAdapterService);
    for (const actionId of catalogActionIds) {
      if (adapter.getRegisteredActionIds().includes(actionId)) continue;
      runner.registerAction(actionId, async () => stubOutput(actionId));
    }
    // Child workflows owned by modules this app does not load.
    for (const canonicalId of catalogChildIds) {
      if (runner.getWorkflow(canonicalId)) continue;
      // A collected batch is checked against what its own child action returns.
      const ownActionId = canonicalId.replace(/-item$/, '');
      const childActionId = getActionDefinition(ownActionId)
        ? ownActionId
        : (catalogActionIds[0] as string);
      if (!adapter.getRegisteredActionIds().includes(childActionId)) {
        runner.registerAction(childActionId, async () =>
          stubOutput(childActionId),
        );
      }
      runner.registerWorkflow({
        canonicalId,
        definition: {
          edges: [],
          nodes: [actionNode(childActionId)],
        },
        description: canonicalId,
        label: canonicalId,
        resultNodeId: 'act',
        retention: SystemWorkflowRetention.BACKGROUND,
      });
    }
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  it.each(forbiddenNodes)(
    'refuses to save %s',
    async (_name, node, refusal) => {
      const response = await post('/workflows', {
        edges: [],
        label: 'Customer workflow',
        nodes: [node],
      });

      expect(response.status, JSON.stringify(response.body)).toBe(400);
      expect(JSON.stringify(response.body)).toContain(refusal);
    },
  );

  it.each(forbiddenNodes)(
    'refuses to run %s saved earlier, and leaves it as saved',
    async (_name, node, refusal) => {
      const workflowId = await createWorkflow({
        edges: [],
        label: 'Saved earlier',
        nodes: [gateNode],
      });
      const saved = buildWorkflowVersionDefinition({
        edges: [],
        inputVariables: [],
        nodes: [node],
      });
      const version = await prisma.workflowVersion.create({
        data: {
          contentHash: saved.contentHash,
          graph: toPrismaJson(saved.graph),
          inputSchema: toPrismaJson(saved.inputSchema),
          organizationId,
          userId,
          version: 2,
          workflowId,
        },
      });
      await prisma.workflow.update({
        data: { currentVersionId: version.id },
        where: { id: workflowId },
      });
      const gatesBefore = await prisma.workflowExecution.count({
        where: { isDeleted: false },
      });

      const execution = await execute(workflowId);

      expect(execution.status).toBe('FAILED');
      expect(execution.error).toContain(refusal);
      expect(execution.failure).toMatchObject({ title: REFUSAL_TITLE });
      // Only the refused run itself was recorded: no child run was started.
      expect(
        await prisma.workflowExecution.count({ where: { isDeleted: false } }),
      ).toBe(gatesBefore + 1);
      const stored = await prisma.workflowVersion.findFirstOrThrow({
        where: { id: version.id, organizationId },
      });
      expect(stored.graph).toEqual(version.graph);
    },
  );

  it.each(unrecordedStarts)(
    'refuses to start a child with %s',
    async (_name, nodes, edges, lock) => {
      const workflowId = await createWorkflow({
        edges: [],
        label: 'Customer workflow',
        nodes: [gateNode],
      });
      const saved = buildWorkflowVersionDefinition({
        edges: [...edges],
        inputVariables: [],
        nodes: [...nodes],
      });
      const version = await prisma.workflowVersion.create({
        data: {
          contentHash: saved.contentHash,
          graph: toPrismaJson(saved.graph),
          inputSchema: toPrismaJson(saved.inputSchema),
          organizationId,
          userId,
          version: 2,
          workflowId,
        },
      });
      await prisma.workflow.update({
        data: { currentVersionId: version.id },
        where: { id: workflowId },
      });
      if (lock.length > 0) {
        await request(app.getHttpServer())
          .patch(`/workflows/${workflowId}/nodes`)
          .send({ lock })
          .expect(200);
      }
      const queuedBefore = queuedSystemRuns.length;

      const execution = await execute(workflowId);

      expect(execution.status).toBe('FAILED');
      expect(execution.error).toContain(
        `cannot start workflow ${childId} with these items`,
      );
      expect(execution.failure).toMatchObject({ title: REFUSAL_TITLE });
      expect(queuedSystemRuns).toHaveLength(queuedBefore);
    },
  );

  it('runs an ordinary customer workflow and resolves its overdue gate by the sweep', async () => {
    const workflowId = await createWorkflow({
      edges: [],
      label: 'Review then publish',
      nodes: [gateNode],
    });
    const paused = await execute(workflowId);
    expect(paused.status).toBe('RUNNING');
    const result = paused.result as {
      metadata: { pendingApproval: Record<string, unknown> };
    };
    await prisma.workflowExecution.update({
      data: {
        result: toPrismaJson({
          ...result,
          metadata: {
            ...result.metadata,
            pendingApproval: {
              ...result.metadata.pendingApproval,
              requestedAt: new Date(Date.now() - 86_400_000).toISOString(),
            },
          },
        }),
      },
      where: { id: paused.id },
    });

    await sweep.resolveTimedOutReviewGates();
    const queued = queuedSystemRuns.at(-1);
    expect(queued?.canonicalId).toBe('review-gate.timeout.sweep');
    await runner.runWorkflow(queued as RunSystemWorkflowInput);

    const resolved = await prisma.workflowExecution.findFirstOrThrow({
      where: { id: paused.id, isDeleted: false, organizationId },
    });
    expect(resolved.status, String(resolved.error)).toBe('COMPLETED');
  });

  it.each(
    listInstallableSystemWorkflowCatalog().map((entry) => entry.canonicalId),
  )('installs and runs the catalog workflow %s', async (canonicalId) => {
    const workflowId = await createWorkflow({
      sourceType: 'system-catalog',
      templateId: canonicalId,
    });

    const execution = await execute(workflowId);

    expect(execution.failure).not.toMatchObject({ title: REFUSAL_TITLE });
    expect(execution.status, String(execution.error)).toBe('COMPLETED');
    // Every fan-out fed by a discovery step really started a child.
    const fanOuts =
      listInstallableSystemWorkflowCatalog()
        .find((entry) => entry.canonicalId === canonicalId)
        ?.edges?.filter((edge) => edge.targetHandle === 'items')
        .map((edge) => edge.target) ?? [];
    const results = await prisma.workflowExecutionNodeResult.findMany({
      where: { executionId: execution.id, nodeId: { in: fanOuts } },
    });
    expect(results.map((result) => result.output)).toEqual(
      fanOuts.map(() => expect.objectContaining({ count: 1 })),
    );
  });
});
