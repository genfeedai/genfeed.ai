import { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { WorkflowEngineConverterService } from '@api/collections/workflows/services/workflow-engine-converter.service';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import type { WorkflowEventWebhookService } from '@api/services/webhook-client/workflow-event-webhook.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import type { Prisma } from '@genfeedai/prisma';
import type {
  ExecutableNode,
  NodeExecutionResult,
} from '@genfeedai/workflows/engine';
import type { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

const RUN_ORG = 'org-1';
const RUN_USER = 'user-1';
const RUN_WORKFLOW = 'workflow-1';
const RUN_VERSION = 'version-1';

/** A saved step that runs a Genfeed action. */
export const actionNode = (
  id: string,
  actionId = 'llm',
  config: Row = {},
): Row => ({
  data: { config: { actionId, parameters: {}, ...config }, label: id },
  id,
  position: { x: 0, y: 0 },
  type: 'genfeedAction',
});

/** A saved review gate or delay step. */
export const stepNode = (id: string, type: string, config: Row = {}): Row => ({
  data: { config, label: id },
  id,
  position: { x: 0, y: 0 },
  type,
});

export const link = (
  source: string,
  target: string,
  targetHandle = 'content',
): Row => ({
  id: `${source}-${target}`,
  source,
  target,
  targetHandle,
});

const readRecord = (value: unknown): Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Row)
    : {};

export type WorkflowRunWorldOptions = {
  brandId?: string | null;
  edges?: Row[];
  inputVariables?: Row[];
  nodes?: Row[];
  workflow?: Row;
};

/**
 * The workflow executor with its real run, review gate, claim, progress and
 * finishing services on in-memory tables. The actions of the steps, the queue,
 * the websocket, the webhooks and the activity bell are fakes.
 */
export function createWorkflowRunWorld({
  brandId = null,
  edges = [],
  inputVariables = [],
  nodes = [actionNode('draft')],
  workflow: workflowColumns = {},
}: WorkflowRunWorldOptions = {}) {
  const tables = createInMemoryTables({
    defaults: {
      workflow: {
        brandId: null,
        executionCount: 0,
        isScheduleEnabled: false,
        lifecycle: 'PUBLISHED',
        status: 'ACTIVE',
      },
      workflowExecution: {
        completedAt: null,
        error: null,
        failedNodeId: null,
        startedAt: null,
        strategyId: null,
        totalNodes: null,
      },
      workflowNodeClaim: { error: null, output: null },
    },
    relations: {
      member: {
        organization: {
          from: 'organizationId',
          table: 'organization',
          to: 'id',
        },
        role: { from: 'roleId', table: 'role', to: 'id' },
        user: { from: 'userId', table: 'user', to: 'id' },
      },
      workflow: {
        currentVersion: {
          from: 'currentVersionId',
          table: 'workflowVersion',
          to: 'id',
        },
      },
      workflowExecution: {
        nodeClaims: {
          from: 'id',
          isMany: true,
          table: 'workflowNodeClaim',
          to: 'executionId',
        },
        nodeResults: {
          from: 'id',
          isMany: true,
          table: 'workflowExecutionNodeResult',
          to: 'executionId',
        },
        workflow: { from: 'workflowId', table: 'workflow', to: 'id' },
      },
      workflowVersion: {
        workflow: { from: 'workflowId', table: 'workflow', to: 'id' },
      },
    },
    unique: {
      workflowExecution: ['organizationId', 'idempotencyKey'],
      workflowNodeClaim: ['executionId', 'nodeId'],
    },
  });

  const resultOf = (id: unknown): Row | undefined =>
    tables.table('workflowExecution').find((row) => row.id === id);

  /** The upsert of one step's result, as the SQL statement does it. */
  const writeNodeResult = (values: unknown[]) => {
    const [
      nodeId,
      ,
      nodeType,
      status,
      input,
      output,
      error,
      startedAt,
      completedAt,
      progress,
      retryCount,
      creditsUsed,
      executionId,
    ] = values;
    const execution = resultOf(executionId);
    if (!execution) return [];
    const results = tables.table('workflowExecutionNodeResult');
    const known = results.find(
      (row) => row.executionId === executionId && row.nodeId === nodeId,
    );
    const json = (text: unknown) =>
      typeof text === 'string' ? JSON.parse(text) : undefined;
    const given: Row = Object.fromEntries(
      Object.entries({
        completedAt,
        creditsUsed,
        input: json(input),
        output: json(output),
        progress,
        retryCount,
        startedAt: known?.startedAt ? undefined : startedAt,
      }).filter(([, value]) => value !== null && value !== undefined),
    );
    const columns = {
      ...given,
      nodeType,
      status,
      ...(String(status).toLowerCase() === 'completed' || error !== null
        ? { error }
        : {}),
    };
    if (known) Object.assign(known, columns);
    else
      tables.insert('workflowExecutionNodeResult', {
        error: null,
        ...columns,
        executionId,
        nodeId,
        organizationId: execution.organizationId,
      });
    const own = results.filter((row) => row.executionId === executionId);
    const done = own.filter((row) =>
      ['completed', 'failed', 'skipped'].includes(
        String(row.status).toLowerCase(),
      ),
    ).length;
    execution.totalNodes ??= own.length;
    execution.progress = Math.round(
      (done * 100) / Math.max(Number(execution.totalNodes), 1),
    );
    return [{ id: execution.id, progress: execution.progress }];
  };

  /** `result.metadata || <updates>`, as the SQL statement does it. */
  const mergeMetadata = ([updates, executionId]: unknown[]) => {
    const execution = resultOf(executionId);
    if (!execution) return [];
    const result = readRecord(execution.result);
    execution.result = {
      ...result,
      metadata: {
        ...readRecord(result.metadata),
        ...JSON.parse(String(updates)),
      },
    };
    return [{ id: execution.id, progress: execution.progress }];
  };

  /** The three statements that lease, finish and release a review gate. */
  const writeGate = (statement: string, values: unknown[]) => {
    const isFinish = statement.includes("'null'::jsonb");
    const isRelease = statement.includes("- 'resolutionClaim'");
    const isLease = !isFinish && !isRelease;
    const [executionId, nodeId, token] = isLease
      ? [values[1], values[2], values[0]]
      : values;
    const execution = resultOf(executionId);
    const result = readRecord(execution?.result);
    const metadata = readRecord(result.metadata);
    const gate = readRecord(metadata.pendingApproval);
    const lease = readRecord(gate.resolutionClaim);
    if (!execution || gate.nodeId !== nodeId) return 0;
    if (isLease) {
      const isHeld = Number(lease.expiresAtMs ?? 0) > Date.now();
      if (execution.status !== 'RUNNING' || execution.completedAt || isHeld)
        return 0;
    } else if (lease.claimToken !== token) return 0;
    const { resolutionClaim: _released, ...open } = gate;
    execution.result = {
      ...result,
      metadata: {
        ...metadata,
        pendingApproval: isFinish
          ? null
          : isRelease
            ? open
            : { ...gate, resolutionClaim: JSON.parse(String(token)) },
      },
    };
    return 1;
  };

  /** A template literal passes its parts, `Prisma.sql` passes one object. */
  const read = (first: unknown, rest: unknown[]) =>
    Array.isArray(first)
      ? { statement: first.join('?'), values: rest }
      : {
          statement: (first as Prisma.Sql).strings.join('?'),
          values: (first as Prisma.Sql).values,
        };

  const events = new Map<string, (args: Row) => void>();
  /** The one aggregate the run uses; the tables have none of their own. */
  const nodeResults = tables.model('workflowExecutionNodeResult');
  const aggregate = async ({ where }: Row) => {
    const found = await nodeResults.findMany({ where });
    return {
      _sum: {
        creditsUsed: found.reduce(
          (sum, row) => sum + Number(readRecord(row).creditsUsed ?? 0),
          0,
        ),
      },
    };
  };

  /**
   * The tables cannot express `every`, so a run update that has one is checked
   * here and, when a related row breaks it, matched against no run.
   */
  const relationTables = {
    nodeClaims: 'workflowNodeClaim',
    nodeResults: 'workflowExecutionNodeResult',
  };
  const applyEvery = (args: Row) => {
    const where: Row = { ...readRecord(args.where) };
    for (const [relation, table] of Object.entries(relationTables)) {
      const { every, ...others } = readRecord(where[relation]);
      if (!every) continue;
      const isBroken = tables
        .table(table)
        .filter((row) => row.executionId === where.id)
        .some((row) =>
          Object.entries(readRecord(every)).some(
            ([column, wanted]) =>
              String(row[column]).toLowerCase() !==
              String(wanted).toLowerCase(),
          ),
        );
      where[relation] = Object.keys(others).length ? others : undefined;
      if (isBroken) where.id = 'no-such-run';
    }
    args.where = where;
  };

  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      methods: {
        workflowExecutionNodeResult: { ...nodeResults, aggregate },
        $executeRaw: async (first: unknown, ...rest: unknown[]) => {
          const { statement, values } = read(first, rest);
          return writeGate(statement, values);
        },
        $queryRaw: async (first: unknown, ...rest: unknown[]) => {
          const { statement, values } = read(first, rest);
          if (statement.includes('workflow_execution_node_results ('))
            return writeNodeResult(values);
          if (statement.includes("'{metadata}'")) return mergeMetadata(values);
          // What a retried run has spent: nothing yet.
          if (statement.includes('AS "charged"'))
            return [{ allocated: 0, charged: 0 }];
          return [];
        },
      },
      onQuery: (statement, args) => {
        events.get(statement)?.(args);
        if (statement === 'workflowExecution.updateMany') applyEvery(args);
      },
    }) as object,
  );

  const logger = createMockLogger();
  /** The errors in the log, oldest first. */
  const errors: unknown[] = [];
  logger.error = vi.fn((message: unknown) => {
    errors.push(message);
  });

  for (const key of ['owner', 'admin', 'creator'])
    tables.insert('role', { id: key, isDeleted: false, key });
  /** A member of the organization, with their account. */
  const addMember = (userId: string, roleId = 'owner'): Row => {
    tables.insert('user', { id: userId, isDeleted: false });
    return tables.insert('member', {
      brands: [],
      id: `member-${tables.table('member').length + 1}`,
      isActive: true,
      isDeleted: false,
      organizationId: RUN_ORG,
      roleId,
      userId,
    });
  };

  const organization = tables.insert('organization', {
    id: RUN_ORG,
    userId: RUN_USER,
  });
  const member = addMember(RUN_USER);
  const version = tables.insert('workflowVersion', {
    contentHash: `sha256:v1:${'a'.repeat(64)}`,
    graph: { edges, lockedNodeIds: [], nodes },
    id: RUN_VERSION,
    inputSchema: inputVariables,
    organizationId: RUN_ORG,
    userId: RUN_USER,
    version: 1,
    workflowId: RUN_WORKFLOW,
  });
  const workflow = tables.insert('workflow', {
    brandId,
    config: {},
    currentVersionId: RUN_VERSION,
    id: RUN_WORKFLOW,
    label: 'Launch posts',
    metadata: {},
    organizationId: RUN_ORG,
    userId: RUN_USER,
    ...workflowColumns,
  });

  /** The steps that ran, with what reached them and who they ran as. */
  const ran: Array<{
    actorUserId: unknown;
    inputs: Row;
    node: ExecutableNode;
    nodeId: string;
  }> = [];
  /** What a step answers instead of its own id; a function may throw. */
  const answers = new Map<
    string,
    () => Partial<NodeExecutionResult> | Promise<Partial<NodeExecutionResult>>
  >();
  const converter = new WorkflowEngineConverterService();
  const engine = {
    applyRuntimeInputValues: converter.applyRuntimeInputValues.bind(converter),
    applyScheduledDigestCharge: async () => undefined,
    convertToExecutableWorkflow:
      converter.convertToExecutableWorkflow.bind(converter),
    executeNode: async (
      node: ExecutableNode,
      inputs: Map<string, unknown>,
      context?: { userId?: string },
    ): Promise<NodeExecutionResult> => {
      ran.push({
        actorUserId: context?.userId,
        inputs: Object.fromEntries(inputs),
        node,
        nodeId: node.id,
      });
      const answer = await answers.get(node.id)?.();
      return {
        completedAt: new Date(),
        creditsUsed: 0,
        nodeId: node.id,
        output: { from: node.id },
        retryCount: 0,
        startedAt: new Date(),
        status: 'completed',
        ...answer,
      };
    },
  };

  /** What the screens were told, oldest first. */
  const published: Array<{ kind: string; payload: unknown[] }> = [];
  const tell =
    (kind: string) =>
    async (...payload: unknown[]) => {
      published.push({ kind, payload });
    };
  /** The delayed resumes on the queue. */
  const delayed: Array<{ data: Row; delayMs: number }> = [];
  /** The run outcomes sent to the organization's webhooks. */
  const outcomes: Row[] = [];
  /** The activities recorded for the bell. */
  const activities: Row[] = [];

  const executions = new WorkflowExecutionsService(
    prisma,
    logger,
    {
      emitExecutionOutcome: async (outcome: Row) => {
        outcomes.push(outcome);
      },
    } as unknown as WorkflowEventWebhookService,
    {
      afterCommit: async () => undefined,
      recordInTransaction: async (_tx: unknown, activity: Row) => {
        activities.push(activity);
        return { commit: null };
      },
    } as unknown as ActivityRecorderService,
    new AgentStrategiesService(prisma, logger),
    new AgentStrategySpendService(prisma, {
      get: () => undefined,
    } as unknown as ConfigService),
  );

  /** A second executor on the same tables, as another API process would be. */
  const createExecutor = (
    ...optional: Array<unknown>
  ): WorkflowExecutorService =>
    new WorkflowExecutorService(
      prisma,
      logger,
      engine as unknown as ConstructorParameters<
        typeof WorkflowExecutorService
      >[2],
      executions,
      {
        queueDelayedResume: async (data: Row, delayMs: number) => {
          delayed.push({ data, delayMs });
        },
      } as unknown as ConstructorParameters<typeof WorkflowExecutorService>[4],
      {
        emit: tell('event'),
        publishBackgroundTaskUpdate: tell('task'),
        publishWorkflowStatus: tell('status'),
      } as unknown as NotificationsPublisherService,
      ...(optional as []),
    );

  const rows = (table: string): readonly Row[] => tables.table(table);

  return {
    activities,
    addMember,
    answers,
    createExecutor,
    delayed,
    errors,
    events,
    executions,
    executor: createExecutor(),
    insert: tables.insert,
    member,
    organization,
    outcomes,
    prisma,
    published,
    ran,
    rows,
    /** The ids of the steps that ran, in order. */
    ranIds: () => ran.map((step) => step.nodeId),
    /** The stored run, by default the only or latest one. */
    run: (id?: string): Row => {
      const all = tables.table('workflowExecution');
      const found = id ? all.find((row) => row.id === id) : all.at(-1);
      if (!found) throw new Error('No run is stored');
      return found;
    },
    /** The stored result of one step of the latest run. */
    step: (nodeId: string): Row | undefined =>
      tables
        .table('workflowExecutionNodeResult')
        .filter((row) => row.nodeId === nodeId)
        .at(-1),
    version,
    workflow,
  };
}

export type WorkflowRunWorld = ReturnType<typeof createWorkflowRunWorld>;
