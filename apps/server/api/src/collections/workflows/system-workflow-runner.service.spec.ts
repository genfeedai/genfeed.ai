import {
  buildClipperContinuityQaWorkflowDefinition,
  buildClipperContinuityWorkflowDefinition,
} from '@api/collections/clipper-projects/services/clipper-continuity-workflow-definition';
import {
  buildClipperFactoryWorkflowDefinition,
  buildClipperGenerationChildWorkflowDefinition,
} from '@api/collections/clipper-projects/services/clipper-factory-workflow-definition';
import { buildClipperGenerationWorkflowDefinition } from '@api/collections/clipper-projects/services/clipper-generation-workflow-definition';
import {
  buildRssItemWorkflowDefinition,
  buildRssSourceWorkflowDefinition,
} from '@api/collections/rss-sources/services/rss-sweep-workflow-definition';
import { buildSocialSourceHistoryImportWorkflowDefinition } from '@api/collections/social-sources/services/social-source-history-import-workflow-definition';
import { buildSocialSourceOwnAccountResyncItemWorkflowDefinition } from '@api/collections/social-sources/services/social-source-own-account-resync-workflow-definition';
import { buildScopedTrendTaskWorkflowDefinition } from '@api/collections/trends/services/trends-maintenance-workflow-definition';
import {
  buildVisualProjectFailureWorkflowDefinition,
  buildVisualProjectWorkflowDefinition,
} from '@api/collections/visual-projects/services/visual-project-workflow-definition';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { WorkflowEngineAdapterService } from '@api/collections/workflows/services/workflow-engine-adapter.service';
import {
  type EnqueueSystemWorkflowOptions,
  WorkflowExecutionQueueService,
} from '@api/collections/workflows/services/workflow-execution-queue.service';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import {
  buildHiddenSystemWorkflowMetadata,
  HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
  SYSTEM_WORKFLOW_METADATA_KEY,
  SYSTEM_WORKFLOW_PRINCIPAL_ID,
} from '@api/collections/workflows/system-workflow.contract';
import {
  type RunSystemWorkflowInput,
  type SystemWorkflowActionRequest,
  type SystemWorkflowGraphDefinition,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';
import { buildWorkflowVersionDefinition } from '@api/collections/workflows/workflow-version-definition';
import {
  WORKFLOW_ENGINE_ADAPTER,
  WORKFLOW_EXECUTOR,
} from '@api/collections/workflows/workflows.tokens';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import {
  getOrganizationModuleExecutionContext,
  runWithOrganizationModule,
} from '@api/common/organization-modules/organization-module-execution.context';
import {
  buildCampaignDmBatchWorkflowDefinition,
  buildCampaignDmWorkflowDefinition,
} from '@api/services/campaign/campaign-dm-workflow-definition';
import {
  buildCampaignReplyBatchWorkflowDefinition,
  buildCampaignReplyPreviewWorkflowDefinition,
  buildCampaignReplyWorkflowDefinition,
} from '@api/services/campaign/campaign-reply-workflow-definition';
import { buildTelegramDistributionWorkflowDefinition } from '@api/services/distribution/telegram/telegram-distribution-workflow-definition';
import {
  buildAuthorReplyDraftWorkflowDefinition,
  buildAuthorReplySendWorkflowDefinition,
} from '@api/services/reply-bot/author-reply-workflow-definition';
import {
  buildReplyBotContentWorkflowDefinition,
  buildReplyBotDmWorkflowDefinition,
  buildReplyBotOrganizationWorkflowDefinition,
  buildReplyBotTestWorkflowDefinition,
  buildReplyBotWorkflowDefinition,
} from '@api/services/reply-bot/reply-bot-workflow-definition';
import {
  buildReplyInboundWorkflowDefinition,
  buildReplyPostWatchWorkflowDefinition,
} from '@api/services/reply-bot/reply-ingestion-workflow-definition';
import {
  buildTwitterDraftWorkflowDefinition,
  buildTwitterPublishWorkflowDefinition,
  buildTwitterSearchWorkflowDefinition,
} from '@api/services/twitter-pipeline/twitter-pipeline-workflow-definition';
import { createGenfeedActionNode } from '@genfeedai/actions';
import {
  MemberRole,
  WorkflowExecutionTrigger,
  WorkflowStatus,
} from '@genfeedai/contracts';
import {
  ORGANIZATION_MODULES,
  type OrganizationModuleId,
} from '@genfeedai/contracts/constants';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { Prisma } from '@genfeedai/prisma';
import type { NodeExecutor } from '@genfeedai/workflows/engine';
import { createMockLogger } from '@libs/logger/logger.mock';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const ORG = 'org-1';
const OTHER_ORG = 'org-2';
const PERSON = 'person-1';
const { BACKGROUND, INTERACTIVE, SCHEDULED_PUBLISH } =
  SystemWorkflowDispatchClass;

type Row = Record<string, unknown>;
type StepRequest = SystemWorkflowActionRequest & { node: string };

const isRow = (value: unknown): value is Row =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof Date);

/** How rows of one table find rows of another. */
const RELATIONS: Record<
  string,
  Record<string, { from: string; isMany?: true; table: string; to: string }>
> = {
  member: {
    organization: { from: 'organizationId', table: 'organization', to: 'id' },
    role: { from: 'roleId', table: 'role', to: 'id' },
    user: { from: 'userId', table: 'user', to: 'id' },
  },
  organization: {
    settings: {
      from: 'id',
      table: 'organizationSetting',
      to: 'organizationId',
    },
  },
  workflow: {
    currentVersion: {
      from: 'currentVersionId',
      table: 'workflowVersion',
      to: 'id',
    },
  },
  workflowExecution: {
    nodeResults: {
      from: 'id',
      isMany: true,
      table: 'workflowExecutionNodeResult',
      to: 'executionId',
    },
    workflow: { from: 'workflowId', table: 'workflow', to: 'id' },
    workflowVersion: {
      from: 'workflowVersionId',
      table: 'workflowVersion',
      to: 'id',
    },
  },
  workflowVersion: {
    workflow: { from: 'workflowId', table: 'workflow', to: 'id' },
  },
};

/** Columns two rows of a table may not share. */
const UNIQUE: Record<string, string[]> = {
  workflowExecution: ['organizationId', 'idempotencyKey'],
  workflowNodeClaim: ['executionId', 'nodeId'],
};

/** In-memory tables that filter, select, join and sort like the database. */
function createTables() {
  const rows: Record<string, Row[]> = {};
  const table = (name: string): Row[] => {
    rows[name] ??= [];
    return rows[name];
  };
  let created = 0;

  const related = (name: string, row: Row, field: string) => {
    const relation = RELATIONS[name]?.[field];
    if (!relation) return undefined;
    const found = table(relation.table).filter(
      (other) => other[relation.to] === row[relation.from],
    );
    return { ...relation, found };
  };
  const matches = (name: string, row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([field, wanted]) => {
      if (wanted === undefined) return true;
      if (field === 'AND')
        return (wanted as Row[]).every((part) => matches(name, row, part));
      if (field === 'OR')
        return (wanted as Row[]).some((part) => matches(name, row, part));
      if (field === UNIQUE[name]?.join('_'))
        return matches(name, row, wanted as Row);
      const relation = related(name, row, field);
      if (relation && isRow(wanted)) {
        const filter = (isRow(wanted.is) ? wanted.is : wanted) as Row;
        return relation.found.some((other) =>
          matches(relation.table, other, filter),
        );
      }
      const value = row[field] ?? null;
      if (!isRow(wanted)) return value === wanted;
      if ('path' in wanted) {
        const inner = (wanted.path as string[]).reduce<unknown>(
          (json, key) => (isRow(json) ? json[key] : undefined),
          value,
        );
        if ('equals' in wanted) return inner === wanted.equals;
        if ('not' in wanted) return inner !== undefined && inner !== null;
        if ('string_starts_with' in wanted)
          return String(inner ?? '\0').startsWith(
            String(wanted.string_starts_with),
          );
      }
      if (wanted.equals === Prisma.DbNull) return value === null;
      if ('in' in wanted) return (wanted.in as unknown[]).includes(value);
      if ('not' in wanted) return value !== wanted.not;
      if ('lte' in wanted)
        return value !== null && Number(value) <= Number(wanted.lte);
      throw new Error(`Unsupported filter on ${name}.${field}`);
    });

  /** The row as the database returns it: only what was asked for. */
  const project = (name: string, row: Row, args: Row): Row => {
    const chosen = (args.select ?? args.include) as Row | undefined;
    const result: Row = args.select ? {} : structuredClone(row);
    for (const [field, choice] of Object.entries(chosen ?? {})) {
      if (!choice) continue;
      const relation = related(name, row, field);
      if (!relation) {
        result[field] = structuredClone(row[field] ?? null);
        continue;
      }
      const joined = relation.found.map((other) =>
        project(relation.table, other, isRow(choice) ? choice : {}),
      );
      result[field] = relation.isMany ? joined : (joined[0] ?? null);
    }
    return result;
  };
  const sortValue = (
    name: string,
    row: Row,
    order: Row,
  ): [unknown, boolean] => {
    const [field, direction] = Object.entries(order)[0];
    const relation = related(name, row, field);
    return relation
      ? sortValue(relation.table, relation.found[0] ?? {}, direction as Row)
      : [row[field], direction === 'desc'];
  };
  const find = (name: string, args: Row): Row[] => {
    const found = table(name).filter((row) =>
      matches(name, row, args.where as Row),
    );
    for (const order of [args.orderBy ?? []].flat().reverse() as Row[]) {
      found.sort((a, b) => {
        const [left, isDescending] = sortValue(name, a, order);
        const [right] = sortValue(name, b, order);
        if (left === right) return 0;
        return (left as string) < (right as string) === isDescending ? 1 : -1;
      });
    }
    const distinct = (args.distinct ?? []) as string[];
    const seen = new Set<string>();
    return found.filter((row) => {
      const key = JSON.stringify(distinct.map((field) => row[field]));
      if (distinct.length === 0 || !seen.has(key)) return seen.add(key);
      return false;
    });
  };
  const write = (row: Row, data: Row) => {
    for (const [field, value] of Object.entries(data)) {
      if (value === undefined) continue;
      if (value === Prisma.DbNull) row[field] = null;
      else if (isRow(value) && 'increment' in value)
        row[field] = Number(row[field] ?? 0) + Number(value.increment);
      else row[field] = structuredClone(value);
    }
    row.updatedAt = new Date();
    // The database keeps this column in step with the metadata by a trigger.
    if (
      isRow(row.metadata) &&
      isRow(row.metadata[SYSTEM_WORKFLOW_METADATA_KEY])
    )
      row.systemWorkflowCanonicalId =
        row.metadata[SYSTEM_WORKFLOW_METADATA_KEY].canonicalId;
    return row;
  };
  const taken = (name: string, data: Row) =>
    table(name).find(
      (row) =>
        UNIQUE[name]?.every(
          (field) => data[field] != null && row[field] === data[field],
        ) ?? false,
    );
  const insert = (name: string, data: Row) => {
    if (taken(name, data))
      throw Object.assign(new Error('Unique constraint failed'), {
        code: 'P2002',
      });
    created += 1;
    const row = write(
      { createdAt: new Date(), id: `${name}-${created}`, isDeleted: false },
      data,
    );
    table(name).push(row);
    return row;
  };

  const model = (name: string) => {
    const findFirst = async (args: Row) => {
      const [row] = find(name, args);
      return row ? project(name, row, args) : null;
    };
    const findOrThrow = async (args: Row) => {
      const row = await findFirst(args);
      if (!row) throw new Error(`No ${name} found`);
      return row;
    };
    return {
      count: async (args: Row) => find(name, args).length,
      create: async (args: Row) =>
        project(name, insert(name, args.data as Row), args),
      createMany: async ({ data }: { data: Row | Row[] }) => {
        const fresh = [data].flat().filter((row) => !taken(name, row));
        for (const row of fresh) insert(name, row);
        return { count: fresh.length };
      },
      deleteMany: async (args: Row) => {
        const gone = new Set(find(name, args));
        rows[name] = table(name).filter((row) => !gone.has(row));
        return { count: gone.size };
      },
      findFirst,
      findFirstOrThrow: findOrThrow,
      findMany: async (args: Row) =>
        find(name, args)
          .slice(0, (args.take as number | undefined) ?? Infinity)
          .map((row) => project(name, row, args)),
      findUnique: findFirst,
      findUniqueOrThrow: findOrThrow,
      update: async (args: Row) => {
        const [row] = find(name, args);
        if (!row) throw new Error(`No ${name} to update`);
        return project(name, write(row, args.data as Row), args);
      },
      updateMany: async (args: Row) => {
        const found = find(name, args);
        for (const row of found) write(row, args.data as Row);
        return { count: found.length };
      },
      upsert: async (args: Row) => {
        const [row] = find(name, args);
        return project(
          name,
          row
            ? write(row, args.update as Row)
            : insert(name, args.create as Row),
          args,
        );
      },
    };
  };
  return { insert, model, table };
}

/**
 * The runner on in-memory tables and queues. The engine and its admission, the
 * executor, the run records, the queue service and module access are the real
 * ones. Every step reports to `world.onStep`, which stands for the work behind
 * the action.
 */
function createWorld() {
  const tables = createTables();
  const flags: Record<string, boolean> = Object.fromEntries(
    Object.values(ORGANIZATION_MODULES).map(({ platformFlagKey }) => [
      platformFlagKey,
      true,
    ]),
  );
  const ran: Array<
    StepRequest & {
      module: ReturnType<typeof getOrganizationModuleExecutionContext>;
    }
  > = [];
  const jobs: Array<{ data: Row; id: string; opts: Row; queue: string }> = [];
  const failures: Row[] = [];
  const executors = new Map<string, NodeExecutor>();
  let transactions = 0;
  let lastTransaction: Promise<unknown> = Promise.resolve();
  const world = {
    /** What a step does and returns. */
    onStep: async (request: StepRequest): Promise<unknown> => ({
      from: request.node,
    }),
    /** Runs before a table is read; throw to make the database fail. */
    onQuery: (_statement: string) => {},
    /** Runs before a job is stored. */
    onQueue: () => {},
    /** Runs before a transaction, with its position. */
    onTransaction: (_position: number) => {},
  };

  const delegates = new Map<string, unknown>();
  const delegate = (name: string) => {
    const known = delegates.get(name);
    if (known) return known;
    const model = new Proxy(tables.model(name), {
      get: (target, method: string) => {
        const query = target[method as keyof typeof target] as
          | ((args: Row) => Promise<unknown>)
          | undefined;
        if (!query) return undefined;
        return async (args: Row = {}) => {
          world.onQuery(`${name}.${method}`);
          return query(args);
        };
      },
    });
    delegates.set(name, model);
    return model;
  };
  const clientMethods: Record<string, unknown> = {
    $executeRaw: async () => 1,
    /** The one statement that stores what a step returned. */
    $queryRaw: async (statement: { values?: unknown[] }) => {
      const { values } = statement;
      if (!values) return [];
      const [, nodeId, nodeType, status, , output, error] = values;
      const executionId = values[12];
      const stored = tables
        .table('workflowExecutionNodeResult')
        .find(
          (row) => row.executionId === executionId && row.nodeId === nodeId,
        );
      const data = {
        error,
        nodeType,
        status,
        ...(output ? { output: JSON.parse(String(output)) } : {}),
      };
      if (stored) Object.assign(stored, data);
      else
        tables.insert('workflowExecutionNodeResult', {
          ...data,
          executionId,
          nodeId,
        });
      return [{ id: executionId, progress: 0 }];
    },
    $transaction: async (work: (client: unknown) => Promise<unknown>) => {
      transactions += 1;
      world.onTransaction(transactions);
      // One at a time: the database aborts and repeats one that overlaps.
      const run = lastTransaction.then(() => work(prisma));
      lastTransaction = run.catch(() => undefined);
      return run;
    },
  };
  const prisma: unknown = new Proxy(clientMethods, {
    get: (methods, name) => {
      if (typeof name !== 'string' || name === 'then') return undefined;
      if (name in methods) return methods[name];
      return name === 'isCloudTenantGuard' ? false : delegate(name);
    },
  });

  const logger = createMockLogger();
  const moduleAccess = new OrganizationModuleAccessService(
    prisma as never,
    { isSubscriptionGatedFresh: async () => false } as never,
    {
      getFeatureSettingsState: async () => ({
        isResolved: true,
        settings: { flags },
      }),
    } as never,
  );
  const fakeQueue = (queue: string) => ({
    add: async (_name: string, data: Row, opts: Row) => {
      world.onQueue();
      const id = String(opts.jobId);
      jobs.push({ data: structuredClone(data), id, opts, queue });
      return { getState: async () => 'waiting', id };
    },
    getJob: async (id: string) =>
      jobs.some((job) => job.queue === queue && job.id === id)
        ? { getState: async () => 'waiting' }
        : undefined,
  });
  const queueService = new WorkflowExecutionQueueService(
    fakeQueue('interactive') as never,
    fakeQueue('platform') as never,
    fakeQueue('background') as never,
    fakeQueue('agent turns') as never,
    fakeQueue('scheduled publish') as never,
    logger,
    moduleAccess,
  );
  const executions = new WorkflowExecutionsService(
    prisma as never,
    logger,
    { emitExecutionOutcome: async () => undefined } as never,
    {
      afterCommit: async () => undefined,
      recordInTransaction: async (_transaction: unknown, activity: Row) => {
        failures.push(activity);
        return { commit: null };
      },
    } as never,
    {} as never,
    {} as never,
  );
  const adapter = new WorkflowEngineAdapterService(
    logger,
    { register: () => undefined } as never,
    {} as never,
  );
  const register = adapter.registerExecutor.bind(adapter);
  adapter.registerExecutor = (actionId, executor) => {
    register(actionId, executor);
    executors.set(actionId, executor);
  };
  adapter.registerExecutor('delay', async () => ({
    delayMs: 60_000,
    resumeAt: new Date(Date.now() + 60_000).toISOString(),
  }));
  const executor = new WorkflowExecutorService(
    prisma as never,
    logger,
    adapter,
    executions,
    queueService,
  );
  const services = new Map<unknown, unknown>([
    [OrganizationModuleAccessService, moduleAccess],
    [WORKFLOW_ENGINE_ADAPTER, adapter],
    [WORKFLOW_EXECUTOR, executor],
    [WorkflowExecutionQueueService, queueService],
    [WorkflowExecutionsService, executions],
  ]);
  const runner = new SystemWorkflowRunnerService(
    prisma as never,
    { get: (token: unknown) => services.get(token) } as never,
  );
  runner.onModuleInit();
  runner.registerAction('workflow.collect-output', async (request) => {
    const step = { ...request, node: String(request.provenance.nodeId) };
    ran.push({ ...step, module: getOrganizationModuleExecutionContext() });
    return world.onStep(step);
  });

  for (const [id, key] of [
    ['role-owner', MemberRole.OWNER],
    ['role-admin', MemberRole.ADMIN],
    ['role-creator', MemberRole.CREATOR],
  ])
    tables.insert('role', { id, key });
  const addMember = (userId: string, roleId: string, columns: Row = {}) => {
    if (!tables.table('user').some(({ id }) => id === userId))
      tables.insert('user', { id: userId });
    return tables.insert('member', {
      brands: [],
      isActive: true,
      organizationId: ORG,
      roleId,
      userId,
      ...columns,
    });
  };
  for (const [id, owner] of [
    [ORG, 'owner-1'],
    [OTHER_ORG, 'owner-2'],
  ]) {
    tables.insert('organization', { id, userId: owner });
    tables.insert('organizationSetting', { organizationId: id });
    addMember(owner, 'role-owner', { organizationId: id });
  }
  addMember(PERSON, 'role-admin');

  const request = (
    canonicalId: string,
    input: Partial<RunSystemWorkflowInput> = {},
  ): RunSystemWorkflowInput => ({
    actionType: canonicalId,
    canonicalId,
    organizationId: ORG,
    source: 'spec',
    userId: PERSON,
    ...input,
  });
  const switchModule = (moduleId: OrganizationModuleId, isOn: boolean) => {
    flags[ORGANIZATION_MODULES[moduleId].platformFlagKey] = isOn;
  };

  return Object.assign(world, {
    addMember,
    enqueue: (
      canonicalId: string,
      input: Partial<RunSystemWorkflowInput> = {},
      options: EnqueueSystemWorkflowOptions = { dispatchClass: BACKGROUND },
    ) => runner.enqueueWorkflow(request(canonicalId, input), options),
    executors,
    failures,
    insert: tables.insert,
    jobs,
    /** A worker picks up a queued run. */
    pickUp: (executionId: string) =>
      executor.continueExistingExecution(executionId, {
        data: {},
        organizationId: ORG,
        platform: 'manual',
        type: 'manual',
        userId: PERSON,
      }),
    ran,
    register: (...definitions: SystemWorkflowGraphDefinition[]) => {
      for (const definition of definitions) runner.registerWorkflow(definition);
    },
    run: (canonicalId: string, input: Partial<RunSystemWorkflowInput> = {}) =>
      runner.runWorkflow<unknown>(request(canonicalId, input)),
    request,
    runner,
    /** Every stored run, oldest first. */
    runs: () =>
      tables.table('workflowExecution').map((row): Row & { metadata: Row } => ({
        ...row,
        ...(row.result as { inputValues: Row; metadata: Row }),
      })),
    start: (canonicalId: string, input: Partial<RunSystemWorkflowInput> = {}) =>
      runner.startWorkflow(request(canonicalId, input)),
    switchOff: (moduleId: OrganizationModuleId) =>
      switchModule(moduleId, false),
    switchOffAllBut: (moduleId: OrganizationModuleId) => {
      for (const id of Object.keys(
        ORGANIZATION_MODULES,
      ) as OrganizationModuleId[])
        switchModule(id, id === moduleId);
    },
    table: tables.table,
    transactions: () => transactions,
  });
}
type World = ReturnType<typeof createWorld>;

/** One unit of work; it receives the named inputs of the run. */
const step = (id: string, ...inputVariableKeys: string[]) =>
  createGenfeedActionNode({
    actionId: 'workflow.collect-output',
    id,
    inputVariableKeys,
  });
const starter = (
  actionId: string,
  id: string,
  parameters: Row,
  ...inputVariableKeys: string[]
) => createGenfeedActionNode({ actionId, id, inputVariableKeys, parameters });
const forEach = (parameters: Row) =>
  starter('workflow.for-each', 'fan-out', parameters);
const forEachTenant = (parameters: Row) =>
  starter('workflow.for-each-tenant', 'fan-out', parameters);

/** A workflow whose steps run one after another; the last gives the result. */
function chain(
  canonicalId: string,
  nodes: Array<ReturnType<typeof step>>,
  options: Partial<SystemWorkflowGraphDefinition> = {},
): SystemWorkflowGraphDefinition {
  const keys = new Set(nodes.flatMap((node) => node.data.inputVariableKeys));
  return {
    canonicalId,
    definition: {
      edges: nodes.slice(1).map((node, index) => ({
        id: `to-${node.id}`,
        source: nodes[index].id,
        target: node.id,
        targetHandle: 'previous',
      })),
      inputVariables: [...keys].map((key) => ({
        key,
        label: key,
        required: false,
        type: 'json',
      })),
      nodes,
    },
    description: `What ${canonicalId} does`,
    label: `Label of ${canonicalId}`,
    resultNodeId: nodes[nodes.length - 1].id,
    retention: SystemWorkflowRetention.BACKGROUND,
    ...options,
  };
}

const SWITCHED_OFF = { status: 404 };

/** Refused before anything was stored, queued or done. */
const expectNothingStarted = (world: World) => {
  expect(world.ran).toEqual([]);
  expect(world.runs()).toEqual([]);
  expect(world.jobs).toEqual([]);
  expect(world.table('workflow')).toEqual([]);
};

describe('SystemWorkflowRunnerService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('running a workflow', () => {
    it('does its steps in order for the person who asked and returns the result', async () => {
      const world = createWorld();
      world.register(
        chain('report', [step('collect', 'topic'), step('write')]),
      );

      const { provenance, result } = await world.run('report', {
        actionType: 'report.write',
        inputValues: { topic: 'spring' },
        metadata: { batch: 7 },
      });

      expect(result).toEqual({ from: 'write' });
      expect(world.ran).toMatchObject([
        {
          context: { organizationId: ORG, userId: PERSON },
          input: { topic: 'spring' },
          node: 'collect',
        },
        {
          context: { organizationId: ORG, userId: PERSON },
          input: { previous: { from: 'collect' } },
          node: 'write',
        },
      ]);
      const [workflow] = world.table('workflow');
      const [run] = world.runs();
      expect(run).toMatchObject({
        inputValues: { topic: 'spring' },
        metadata: {
          actionType: 'report.write',
          batch: 7,
          canonicalId: 'report',
          isSystemAction: true,
          source: 'spec',
        },
        organizationId: ORG,
        retentionPolicy: 'background',
        status: 'COMPLETED',
        trigger: WorkflowExecutionTrigger.API,
        userId: PERSON,
      });
      expect(provenance).toEqual({
        executionId: run.id,
        workflowId: workflow.id,
        workflowLabel: 'Label of report',
      });
    });

    it('gives each step a key that stays the same when the step is repeated', async () => {
      const world = createWorld();
      world.register(chain('report', [step('write')]));

      const { provenance } = await world.run('report');

      expect(world.ran[0].provenance).toEqual({
        executionId: provenance.executionId,
        idempotencyKey: `workflow:${provenance.executionId}:write`,
        nodeId: 'write',
        workflowId: provenance.workflowId,
        workflowLabel: 'Collect Workflow Output',
      });
    });

    it('shares one platform-owned workflow between organizations', async () => {
      const world = createWorld();
      world.register(chain('report', [step('write')]));

      await world.run('report');
      await world.run('report', {
        organizationId: OTHER_ORG,
        userId: 'owner-2',
      });

      expect(world.table('workflow')).toMatchObject([
        {
          description: 'What report does',
          isScheduleEnabled: false,
          label: 'Label of report',
          organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
          status: WorkflowStatus.ACTIVE,
          userId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
        },
      ]);
      expect(world.table('workflowVersion')).toHaveLength(1);
      expect(world.runs()).toMatchObject([
        { organizationId: ORG, userId: PERSON },
        { organizationId: OTHER_ORG, userId: 'owner-2' },
      ]);
    });

    it('keeps an earlier run on the graph it ran when the code changes', async () => {
      const world = createWorld();
      const before = chain('report', [step('write')]);
      const after = chain('report', [step('write'), step('check')]);

      await world.runner.runDefinition(before, world.request('report'));
      const { result } = await world.runner.runDefinition(
        after,
        world.request('report'),
      );

      expect(result).toEqual({ from: 'check' });
      const [first, second] = world.table('workflowVersion');
      expect([first.version, second.version]).toEqual([1, 2]);
      expect(world.table('workflow')).toMatchObject([
        { currentVersionId: second.id },
      ]);
      expect(world.runs()).toMatchObject([
        { workflowVersionId: first.id },
        { workflowVersionId: second.id },
      ]);
    });

    it('refuses arguments the action does not take and stores no run', async () => {
      const world = createWorld();
      world.register(chain('tool', [step('execute-tool', 'parameters')]));

      await expect(
        world.run('tool', {
          actionType: 'get_brand_context',
          areParametersCheckedFirst: true,
          inputValues: { parameters: { contentType: 'song' } },
        }),
      ).rejects.toMatchObject({
        message:
          'get_brand_context did not run because its arguments are invalid. $.contentType: must be equal to one of the allowed values',
        status: 400,
      });
      expectNothingStarted(world);

      await world.run('tool', {
        actionType: 'get_brand_context',
        areParametersCheckedFirst: true,
        inputValues: {
          parameters: { contentType: 'post', platform: undefined },
        },
      });
      expect(world.runs()).toMatchObject([{ status: 'COMPLETED' }]);
    });

    it('fails with the reason a step gave and does not go on', async () => {
      const world = createWorld();
      world.register(chain('report', [step('collect'), step('write')]));
      world.onStep = async () => {
        throw new Error('The source refused');
      };

      await expect(world.run('report')).rejects.toThrow('The source refused');

      expect(world.ran.map(({ node }) => node)).toEqual(['collect']);
      expect(world.runs()).toMatchObject([
        {
          error: expect.stringContaining('The source refused'),
          failedNodeId: 'collect',
          status: 'FAILED',
        },
      ]);
    });

    it('returns a failed run instead of throwing when it was only started', async () => {
      const world = createWorld();
      world.register(chain('report', [step('write')]));
      world.onStep = async () => {
        throw new Error('The source refused');
      };

      const { execution, userId } = await world.start('report');

      expect(execution).toMatchObject({
        error: expect.stringContaining('The source refused'),
        status: 'FAILED',
      });
      expect(userId).toBe(PERSON);
    });

    it('gives a redelivered request the result of the run it already made', async () => {
      const world = createWorld();
      world.register(chain('report', [step('write')]));

      const first = await world.run('report', { idempotencyKey: 'delivery-1' });
      const again = await world.run('report', { idempotencyKey: 'delivery-1' });

      expect(again).toEqual(first);
      expect(world.ran).toHaveLength(1);
      expect(world.runs()).toMatchObject([{ idempotencyKey: 'delivery-1' }]);
    });

    it('says so when a finished run no longer has its result', async () => {
      const world = createWorld();
      world.register(chain('report', [step('write')]));
      await world.run('report', { idempotencyKey: 'delivery-1' });
      world.table('workflowExecutionNodeResult').length = 0;

      await expect(
        world.run('report', { idempotencyKey: 'delivery-1' }),
      ).rejects.toThrow('report completed without an action result');
    });

    it('hands steps what only this process can hold, and stores none of it', async () => {
      const world = createWorld();
      world.register(chain('report', [step('write')]));
      const runtimeContext = { stream: 'only-in-memory' };

      await world.run('report', { runtimeContext });
      await world.run('report');

      expect(world.ran[0].runtimeContext).toBe(runtimeContext);
      expect(world.ran[1].runtimeContext).toBeUndefined();
      expect(JSON.stringify(world.runs())).not.toContain('only-in-memory');
    });

    it('records the trigger it was given', async () => {
      const world = createWorld();
      world.register(chain('report', [step('write')]));

      await world.run('report', { trigger: WorkflowExecutionTrigger.EVENT });

      expect(world.runs()).toMatchObject([
        { trigger: WorkflowExecutionTrigger.EVENT },
      ]);
    });

    it('links only the posts of this organization that still exist', async () => {
      const world = createWorld();
      world.register(chain('report', [step('write')]));
      world.insert('post', { id: 'mine', organizationId: ORG });
      world.insert('post', { id: 'not-asked', organizationId: ORG });
      world.insert('post', { id: 'theirs', organizationId: OTHER_ORG });
      world.insert('post', {
        id: 'deleted',
        isDeleted: true,
        organizationId: ORG,
      });

      const { provenance } = await world.run('report', {
        postIds: ['mine', 'theirs', 'deleted'],
      });

      const [mine, ...others] = world.table('post');
      expect(mine).toMatchObject({
        sourceWorkflowId: provenance.workflowId,
        sourceWorkflowName: 'Label of report',
        workflowExecutionId: provenance.executionId,
      });
      for (const post of others)
        expect(post).not.toHaveProperty('workflowExecutionId');
    });

    describe('without a named person', () => {
      it('runs as the owner of the organization, active or not', async () => {
        const world = createWorld();
        world.register(chain('report', [step('write')]));
        world.table('member')[0].isActive = false;

        await world.run('report', { userId: undefined });

        expect(world.runs()).toMatchObject([{ userId: 'owner-1' }]);
      });

      it('refuses an organization that does not exist', async () => {
        const world = createWorld();
        world.register(chain('report', [step('write')]));

        await expect(
          world.run('report', {
            organizationId: 'org-unknown',
            userId: undefined,
          }),
        ).rejects.toThrow('Cannot resolve workflow owner');

        expectNothingStarted(world);
      });

      it('lets an admin stand in for an inactive owner and says for whom', async () => {
        const world = createWorld();
        world.register(chain('report', [step('write')]));
        world.table('member')[0].isActive = false;

        await world.run('report', {
          canStandInForOwner: true,
          userId: undefined,
        });

        expect(world.runs()).toMatchObject([
          { metadata: { actingForOwnerUserId: 'owner-1' }, userId: PERSON },
        ]);
      });

      it('does not start when nobody may stand in', async () => {
        const world = createWorld();
        world.register(chain('report', [step('write')]));
        for (const member of world.table('member')) member.isActive = false;

        await expect(
          world.run('report', { canStandInForOwner: true, userId: undefined }),
        ).rejects.toMatchObject({ name: 'ScheduledRunActorUnavailableError' });

        expectNothingStarted(world);
      });
    });

    describe('while other runs write the same shared workflow', () => {
      const conflict = () =>
        Object.assign(new Error('write conflict'), { code: 'P2034' });

      it('tries again and runs once', async () => {
        const world = createWorld();
        world.register(chain('report', [step('write')]));
        world.onTransaction = (position) => {
          if (position <= 2) throw conflict();
        };

        await world.run('report');

        expect(world.table('workflow')).toHaveLength(1);
        expect(world.ran).toHaveLength(1);
      });

      it('gives up in the end with the conflict', async () => {
        vi.useFakeTimers();
        const world = createWorld();
        world.register(chain('report', [step('write')]));
        world.onTransaction = () => {
          throw conflict();
        };

        const run = expect(world.run('report')).rejects.toMatchObject({
          code: 'P2034',
        });
        await vi.runAllTimersAsync();
        await run;

        expectNothingStarted(world);
      });

      it('does not repeat any other database failure', async () => {
        const world = createWorld();
        world.register(chain('report', [step('write')]));
        world.onTransaction = () => {
          throw new Error('connection refused');
        };

        await expect(world.run('report')).rejects.toThrow('connection refused');

        expect(world.transactions()).toBe(1);
        expectNothingStarted(world);
      });
    });

    describe('that is not a registered one', () => {
      it.each<[string, (world: World) => Promise<unknown>]>([
        ['run', (world) => world.run('unknown')],
        ['start', (world) => world.start('unknown')],
        ['queue', (world) => world.enqueue('unknown')],
        [
          'resume',
          (world) =>
            world.runner.runWithRegisteredWorkflowModule(
              world.request('unknown'),
              async () => world.onStep({ node: 'resumed' } as never),
            ),
        ],
      ])('refuses to %s it', async (_how, attempt) => {
        const world = createWorld();
        world.register(chain('report', [step('write')]));

        await expect(attempt(world)).rejects.toThrow(
          'Unknown system workflow: unknown',
        );

        expectNothingStarted(world);
      });

      it('refuses a request that names another workflow than its graph', async () => {
        const world = createWorld();

        await expect(
          world.runner.runDefinition(
            chain('report', [step('write')]),
            world.request('invoice'),
          ),
        ).rejects.toThrow('input invoice does not match definition report');

        expectNothingStarted(world);
      });

      it('refuses a graph without its result step', async () => {
        const world = createWorld();

        await expect(
          world.runner.runDefinition(
            chain('report', [step('write')], { resultNodeId: 'absent' }),
            world.request('report'),
          ),
        ).rejects.toThrow('result node absent does not exist');

        expectNothingStarted(world);
      });

      it('refuses a graph with a step nobody can do', async () => {
        const world = createWorld();

        await expect(
          world.runner.runDefinition(
            chain('report', [starter('videoQa', 'check', {})]),
            world.request('report'),
          ),
        ).rejects.toThrow('action executors missing: report:videoQa');

        expectNothingStarted(world);
      });
    });

    it.each<[string, (world: World) => Promise<unknown>]>([
      ['run', (world) => world.run('extend')],
      ['start', (world) => world.start('extend')],
    ])(
      'refuses to %s paid generation outside the queue, where it is funded',
      async (_how, attempt) => {
        const world = createWorld();
        world.register(
          chain('extend', [step('render')], { generationAdmission: true }),
        );

        await expect(attempt(world)).rejects.toThrow(
          'must use queued execution admission',
        );

        expectNothingStarted(world);
      },
    );
  });

  describe('queueing a workflow', () => {
    it('stores a waiting run and one job that continues exactly that run', async () => {
      const world = createWorld();
      world.register(chain('report', [step('collect'), step('write')]));

      const queued = await world.enqueue('report', {
        inputValues: { topic: 'spring' },
        metadata: { batch: 7 },
      });

      const [workflow] = world.table('workflow');
      const [run] = world.runs();
      expect(queued).toEqual({ executionId: run.id, status: 'PENDING' });
      expect(run).toMatchObject({
        inputValues: { topic: 'spring' },
        metadata: {
          actionType: 'report',
          batch: 7,
          canonicalId: 'report',
          dispatchClass: BACKGROUND,
          isSystemAction: true,
          source: 'spec',
        },
        organizationId: ORG,
        status: 'PENDING',
        totalNodes: 2,
        trigger: WorkflowExecutionTrigger.API,
        userId: PERSON,
        workflowId: workflow.id,
        workflowVersionId: workflow.currentVersionId,
      });
      expect(world.jobs).toMatchObject([
        {
          data: {
            systemRun: {
              input: {
                canonicalId: 'report',
                inputValues: { topic: 'spring' },
                organizationId: ORG,
                trigger: WorkflowExecutionTrigger.API,
                userId: PERSON,
              },
              priorExecution: {
                executionId: run.id,
                status: 'PENDING',
                userId: PERSON,
                workflowId: workflow.id,
                workflowLabel: 'Label of report',
              },
            },
            type: 'system-run',
          },
          id: `system-workflow-${run.id}`,
        },
      ]);
      expect(world.ran).toEqual([]);

      await world.pickUp(queued.executionId);

      expect(world.ran.map(({ node }) => node)).toEqual(['collect', 'write']);
      expect(world.runs()).toMatchObject([{ id: run.id, status: 'COMPLETED' }]);
    });

    it('queues for the owner when no person is named', async () => {
      const world = createWorld();
      world.register(chain('report', [step('write')]));

      await world.enqueue('report', { userId: undefined });

      expect(world.runs()).toMatchObject([{ userId: 'owner-1' }]);
      expect(world.jobs).toMatchObject([
        { data: { systemRun: { input: { userId: 'owner-1' } } } },
      ]);
    });

    it.each([
      // A finished agent turn may have changed things: only a person repeats it.
      ['agent.turn.execute', 'agent', INTERACTIVE, 'agent turns', 1, 'kept'],
      [
        'agent.thread.ui-action',
        'agent',
        INTERACTIVE,
        'agent turns',
        1,
        'kept',
      ],
      [
        'agent.thread.input-response',
        'agent',
        INTERACTIVE,
        'agent turns',
        1,
        'kept',
      ],
      ['report', 'agent', INTERACTIVE, 'interactive', 3, 'kept'],
      ['report', 'batch', BACKGROUND, 'background', 3, 'background'],
      [
        'report',
        'batch',
        SCHEDULED_PUBLISH,
        'scheduled publish',
        3,
        'background',
      ],
      // Platform work must never stand in front of a person's request.
      [
        'report',
        'PlatformWorkflowSchedulesService',
        BACKGROUND,
        'platform',
        3,
        'background',
      ],
      ['agent.turn.execute', 'proactive', INTERACTIVE, 'platform', 1, 'kept'],
    ])(
      'sends %s from %s as %s work to the %s queue',
      async (canonicalId, source, dispatchClass, queue, attempts, retentionPolicy) => {
        const world = createWorld();
        world.register(chain(canonicalId, [step('write')]));

        await world.enqueue(canonicalId, { source }, { dispatchClass });

        expect(world.jobs).toMatchObject([{ opts: { attempts }, queue }]);
        expect(world.runs()).toMatchObject([
          { metadata: { dispatchClass, source }, retentionPolicy },
        ]);
      },
    );

    it('tells the worker when a run is no longer worth starting', async () => {
      vi.useFakeTimers({ now: new Date('2026-10-05T07:00:00.000Z') });
      const world = createWorld();
      world.register(chain('sweep', [step('write')]));

      await world.enqueue(
        'sweep',
        {},
        { dispatchClass: BACKGROUND, expireAfterMs: 60_000 },
      );

      expect(world.jobs).toMatchObject([
        {
          data: {
            systemRun: { expiresAt: Date.parse('2026-10-05T07:01:00.000Z') },
          },
        },
      ]);
    });

    it('queues one run for two requests with the same key', async () => {
      const world = createWorld();
      world.register(chain('report', [step('write')]));

      const first = await world.enqueue('report', { idempotencyKey: 'task-1' });
      const again = await world.enqueue('report', { idempotencyKey: 'task-1' });

      expect(again).toEqual(first);
      expect(world.runs()).toMatchObject([{ idempotencyKey: 'task-1' }]);
      expect(world.jobs).toHaveLength(1);
    });

    it('fails the stored run when the queue is down', async () => {
      const world = createWorld();
      world.register(chain('report', [step('write')]));
      const down = new Error('queue unavailable');
      world.onQueue = () => {
        throw down;
      };

      await expect(
        world.enqueue('report', { idempotencyKey: 'task-1' }),
      ).rejects.toBe(down);

      expect(world.jobs).toEqual([]);
      expect(world.runs()).toMatchObject([
        { error: 'queue unavailable', status: 'FAILED' },
      ]);
    });

    it('keeps a shared run when only one of two requests could queue it', async () => {
      const world = createWorld();
      world.register(chain('report', [step('write')]));
      let attempts = 0;
      world.onQueue = () => {
        attempts += 1;
        if (attempts === 1) throw new Error('queue unavailable');
      };
      const submit = () =>
        world.enqueue('report', { idempotencyKey: 'task-1' });

      const outcomes = await Promise.allSettled([submit(), submit()]);

      expect(outcomes.map(({ status }) => status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      expect(world.runs()).toMatchObject([{ status: 'PENDING' }]);
      expect(world.jobs).toHaveLength(1);
    });

    it('refuses to fund a graph that is not a registered generation', async () => {
      const world = createWorld();
      world.register(
        chain('extend', [step('render')], { generationAdmission: true }),
      );

      await expect(world.enqueue('extend')).rejects.toThrow(
        'System generation admission is unavailable',
      );

      expect(world.runs()).toEqual([]);
      expect(world.jobs).toEqual([]);
    });

    describe('that must be cleaned up after a failure', () => {
      const inputValues = { job: { revisionId: 'revision-1' } };

      it('names only the clean-up its code chose, with the original input', async () => {
        const world = createWorld();
        world.register(
          buildVisualProjectWorkflowDefinition(),
          buildVisualProjectFailureWorkflowDefinition(),
        );

        await world.enqueue('visual-code.execute', {
          inputValues,
          metadata: {
            failureWorkflow: { canonicalId: 'chosen-by-caller' },
          },
        });

        expect(world.jobs[0].data.systemRun).toMatchObject({
          failureWorkflow: { canonicalId: 'visual-code.failure', inputValues },
        });
      });

      it('is not queued while that clean-up is missing', async () => {
        const world = createWorld();
        world.register(buildVisualProjectWorkflowDefinition());

        await expect(world.enqueue('visual-code.execute')).rejects.toThrow(
          'failure definitions missing: visual-code.execute:visual-code.failure',
        );

        expectNothingStarted(world);
      });

      it('finds the clean-up for a job queued before jobs named it', () => {
        const world = createWorld();
        world.register(
          buildVisualProjectWorkflowDefinition(),
          buildVisualProjectFailureWorkflowDefinition(),
        );
        const cleanUpOf = (canonicalId: string, values?: Row) =>
          world.runner.getRegisteredFailureWorkflow({
            canonicalId,
            inputValues: values,
          });

        expect(cleanUpOf('visual-code.execute', inputValues)).toEqual({
          canonicalId: 'visual-code.failure',
          inputValues,
        });
        expect(cleanUpOf('visual-code.execute')).toEqual({
          canonicalId: 'visual-code.failure',
          inputValues: {},
        });
        expect(cleanUpOf('visual-code.failure')).toBeUndefined();
        expect(cleanUpOf('unknown')).toBeUndefined();
      });

      it('settles the record through the last resort when the clean-up failed too', async () => {
        const { runner } = createWorld();
        const settled: unknown[] = [];
        const settle = () =>
          runner.terminalFailures.settle(
            { canonicalId: 'report', inputValues, organizationId: ORG },
            'clean-up failed',
          );
        const lastResort = async (request: unknown) => {
          settled.push(request);
        };

        expect(await settle()).toBe(false);
        runner.terminalFailures.register('report', lastResort);

        expect(await settle()).toBe(true);
        expect(settled).toEqual([
          {
            inputValues,
            organizationId: ORG,
            workflowError: 'clean-up failed',
          },
        ]);
        expect(() =>
          runner.terminalFailures.register('report', lastResort),
        ).toThrow('Duplicate system workflow terminal failure handler: report');
      });
    });
  });

  describe('a workflow that starts others', () => {
    const child = chain('child', [step('work', 'item', 'shared')]);

    describe('for each item, waiting for them', () => {
      it('runs one linked child per item and returns their results in order', async () => {
        const world = createWorld();
        world.register(
          child,
          chain('parent', [
            forEach({
              baseInput: { shared: 'same' },
              childWorkflowId: 'child',
              items: ['a', 'b'],
            }),
          ]),
        );
        world.onStep = async ({ input }) => ({ made: input.item });

        const { provenance, result } = await world.run('parent');

        const [, first, second] = world.runs();
        expect(result).toEqual({
          count: 2,
          results: [first, second].map((run, index) => ({
            index,
            provenance: {
              executionId: run.id,
              workflowId: run.workflowId,
              workflowLabel: 'Label of child',
            },
            result: { made: ['a', 'b'][index] },
          })),
        });
        expect([first, second]).toMatchObject(
          ['a', 'b'].map((item, index) => ({
            inputValues: { item, shared: 'same' },
            metadata: {
              actionType: 'child',
              canonicalId: 'child',
              parentExecutionId: provenance.executionId,
              parentNodeId: 'fan-out',
              parentWorkflowId: provenance.workflowId,
              source: `workflow.for-each:${provenance.executionId}:fan-out`,
              workflowForEachIndex: index,
            },
            organizationId: ORG,
            status: 'COMPLETED',
            trigger: WorkflowExecutionTrigger.API,
            userId: PERSON,
          })),
        );
      });

      it('passes each item under the name the child expects', async () => {
        const world = createWorld();
        world.register(
          chain('child', [step('work', 'post')]),
          chain('parent', [
            forEach({
              childWorkflowId: 'child',
              itemInputKey: 'post',
              items: [{ id: 'post-1' }],
            }),
          ]),
        );

        await world.run('parent');

        expect(world.ran[0].input).toEqual({ post: { id: 'post-1' } });
      });

      it('never works on more items at once than allowed', async () => {
        const world = createWorld();
        world.register(
          child,
          chain('parent', [
            forEach({
              childWorkflowId: 'child',
              items: [1, 2, 3, 4, 5],
              maxConcurrency: 2,
            }),
          ]),
        );
        const working: Array<() => void> = [];
        let active = 0;
        let most = 0;
        world.onStep = async () => {
          active += 1;
          most = Math.max(most, active);
          await new Promise<void>((finish) => working.push(finish));
          active -= 1;
          return {};
        };

        const run = world.run('parent');
        for (let left = 5; left > 0; left -= 1) {
          await vi.waitFor(() =>
            expect(working.length).toBeGreaterThanOrEqual(Math.min(2, left)),
          );
          working.shift()?.();
        }
        await run;

        expect(most).toBe(2);
        expect(world.ran).toHaveLength(5);
      });

      it.each([
        ['stops at the first failure', 'fail-fast', ['bad'], 'FAILED'],
        ['goes on after a failure', 'collect', ['bad', 'good'], 'COMPLETED'],
      ])('%s when told to', async (_what, failureMode, worked, status) => {
        const world = createWorld();
        world.register(
          child,
          chain('parent', [
            forEach({
              childWorkflowId: 'child',
              failureMode,
              items: ['bad', 'good'],
            }),
          ]),
        );
        world.onStep = async ({ input }) => {
          if (input.item === 'bad') throw new Error('Item refused');
          return { made: input.item };
        };

        const { execution } = await world.start('parent');

        expect(world.ran.map(({ input }) => input.item)).toEqual(worked);
        expect(execution.status).toBe(status);
        if (status === 'FAILED')
          expect(execution.error).toContain('Item refused');
        else
          expect(execution.nodeResults[0].output).toMatchObject({
            count: 2,
            results: [
              {
                error: expect.stringContaining('Item refused'),
                index: 0,
                status: 'failed',
              },
              { index: 1, result: { made: 'good' } },
            ],
          });
      });

      it('hands the children what only this process can hold', async () => {
        const world = createWorld();
        world.register(
          child,
          chain('parent', [forEach({ childWorkflowId: 'child', items: [1] })]),
        );
        const runtimeContext = { stream: 'only-in-memory' };

        await world.run('parent', { runtimeContext });

        expect(world.ran[0].runtimeContext).toBe(runtimeContext);
      });
    });

    describe('what a child inherits', () => {
      const executionRetention = {
        purgeAfterHours: 1,
        scrubNodePayloads: 'all',
      };
      const parents: Array<[string, ReturnType<typeof step>]> = [
        ['for each item', forEach({ childWorkflowId: 'child', items: [1] })],
        [
          'on a schedule',
          forEach({ childWorkflowId: 'child', items: [1], mode: 'scheduled' }),
        ],
        [
          'as one child',
          starter('workflow.run-child', 'fan-out', {
            childWorkflowId: 'child',
          }),
        ],
      ];
      /** The metadata of the child, wherever it waits. */
      const childMetadata = (world: World): Row => {
        const [job] = world.jobs;
        if (!job) return world.runs()[1].metadata;
        const { systemRun } = job.data as { systemRun: { input: Row } };
        return systemRun.input.metadata as Row;
      };

      it.each(parents)(
        'names the owner a stand-in runs for: %s',
        async (_how, node) => {
          const world = createWorld();
          world.register(child, chain('parent', [node]));
          world.table('member')[0].isActive = false;

          await world.run('parent', {
            canStandInForOwner: true,
            userId: undefined,
          });

          expect(childMetadata(world)).toMatchObject({
            actingForOwnerUserId: 'owner-1',
          });
        },
      );

      it.each(parents.slice(0, 2))(
        'is deleted as soon as its parent must be: %s',
        async (_how, node) => {
          const world = createWorld();
          world.register(child, chain('parent', [node]));

          await world.run('parent', { metadata: { executionRetention } });

          expect(childMetadata(world)).toMatchObject({ executionRetention });
        },
      );

      it.each(parents)('adds neither on its own: %s', async (_how, node) => {
        const world = createWorld();
        world.register(child, chain('parent', [node]));

        await world.run('parent');

        const metadata = childMetadata(world);
        expect(metadata).not.toHaveProperty('actingForOwnerUserId');
        expect(metadata).not.toHaveProperty('executionRetention');
      });
    });

    describe('for each item, on a schedule', () => {
      const scheduled = (parameters: Row = {}) =>
        chain('parent', [
          forEach({
            baseInput: { shared: 'same' },
            childWorkflowId: 'child',
            initialDelayMs: 1_000,
            interItemDelayMs: 2_000,
            items: ['a', 'b'],
            mode: 'scheduled',
            ...parameters,
          }),
        ]);

      it('queues each child at its own time instead of running it', async () => {
        const world = createWorld();
        world.register(child, scheduled());

        const { provenance, result } = await world.run('parent');

        expect(world.ran).toEqual([]);
        expect(world.jobs).toMatchObject(
          ['a', 'b'].map((item, index) => ({
            data: {
              systemRun: {
                input: {
                  actionType: 'child',
                  canonicalId: 'child',
                  inputValues: { item, shared: 'same' },
                  metadata: {
                    parentExecutionId: provenance.executionId,
                    parentNodeId: 'fan-out',
                    parentWorkflowId: provenance.workflowId,
                    workflowForEachIndex: index,
                  },
                  organizationId: ORG,
                  trigger: WorkflowExecutionTrigger.SCHEDULED,
                  userId: PERSON,
                },
              },
            },
            opts: { delay: 1_000 + index * 2_000 },
          })),
        );
        const [first, second] = world.jobs;
        expect(first.id).not.toBe(second.id);
        expect(result).toEqual({
          count: 2,
          results: [
            { index: 0, jobId: first.id },
            { index: 1, jobId: second.id },
          ],
        });
      });

      it.each([
        ['a person asked for', 'agent', INTERACTIVE, 'interactive'],
        ['background', 'batch', BACKGROUND, 'background'],
        [
          'platform',
          'PlatformWorkflowSchedulesService',
          BACKGROUND,
          'platform',
        ],
      ])(
        'keeps the children of %s work on the queue of their parent',
        async (_what, source, dispatchClass, queue) => {
          const world = createWorld();
          world.register(child, scheduled());
          const { executionId } = await world.enqueue(
            'parent',
            { source },
            { dispatchClass },
          );

          await world.pickUp(executionId);

          expect(world.jobs.map((job) => job.queue)).toEqual([
            queue,
            queue,
            queue,
          ]);
        },
      );

      it('keeps children off the interactive queue when their parent was not queued', async () => {
        const world = createWorld();
        world.register(child, scheduled());

        await world.run('parent');

        expect(world.jobs.map((job) => job.queue)).toEqual([
          'background',
          'background',
        ]);
      });

      it.each(['fail-fast', 'collect'])(
        'fails when its child is not registered (%s)',
        async (failureMode) => {
          const world = createWorld();
          world.register(
            scheduled({ childWorkflowId: 'unknown', failureMode }),
          );

          await expect(world.run('parent')).rejects.toThrow(
            'Unknown system workflow: unknown',
          );

          expect(world.jobs).toEqual([]);
        },
      );
    });

    describe('as one child', () => {
      it('passes its own input on and returns what the child made', async () => {
        const world = createWorld();
        world.register(
          child,
          chain('parent', [
            starter(
              'workflow.run-child',
              'hand-over',
              { childWorkflowId: 'child' },
              'item',
            ),
          ]),
        );
        world.onStep = async ({ input }) => ({ made: input.item });
        const runtimeContext = { stream: 'only-in-memory' };

        const { provenance, result } = await world.run('parent', {
          inputValues: { item: 'a' },
          runtimeContext,
        });

        expect(result).toEqual({ made: 'a' });
        expect(world.ran[0].runtimeContext).toBe(runtimeContext);
        expect(world.runs()[1]).toMatchObject({
          inputValues: { item: 'a' },
          metadata: {
            actionType: 'child',
            canonicalId: 'child',
            parentExecutionId: provenance.executionId,
            parentNodeId: 'hand-over',
            parentWorkflowId: provenance.workflowId,
            source: `workflow.run-child:${provenance.executionId}:hand-over`,
          },
          organizationId: ORG,
          trigger: WorkflowExecutionTrigger.API,
          userId: PERSON,
        });
        expect(world.runs()[1].inputValues).not.toHaveProperty(
          'childWorkflowId',
        );
      });

      it('stops a workflow that keeps starting itself', async () => {
        const world = createWorld();
        world.register(
          chain('loop', [
            starter('workflow.run-child', 'again', { childWorkflowId: 'loop' }),
          ]),
        );

        await expect(world.run('loop')).rejects.toThrow(
          'nesting exceeds 8 levels',
        );

        expect(world.runs()).toHaveLength(8);
      });
    });

    describe('in every organization', () => {
      const perOrganization = (
        organizationIds: Array<string | undefined>,
        parameters: Row = {},
      ) =>
        chain('parent', [
          forEachTenant({
            childWorkflowId: 'child',
            failureMode: 'collect',
            items: organizationIds.map((organizationId) => ({
              organizationId,
              size: 1,
            })),
            ...parameters,
          }),
        ]);

      it('runs each child in its organization, as the owner of it', async () => {
        const world = createWorld();
        world.register(child, perOrganization([OTHER_ORG, ORG]));

        await world.run('parent');

        expect(world.runs().slice(1)).toMatchObject([
          { organizationId: OTHER_ORG, userId: 'owner-2' },
          { organizationId: ORG, userId: 'owner-1' },
        ]);
        expect(world.ran.map(({ context }) => context.organizationId)).toEqual([
          OTHER_ORG,
          ORG,
        ]);
      });

      it.each(['await', 'scheduled'])(
        'still serves the others when one may not use the module (%s)',
        async (mode) => {
          const world = createWorld();
          world.register(
            { ...child, organizationModule: 'publishing' },
            perOrganization([ORG, OTHER_ORG], { mode }),
          );
          // Its settings cannot be read, so its access cannot be confirmed.
          world.table('organizationSetting').shift();

          const { result } = await world.run('parent');

          expect(result).toMatchObject({
            count: 2,
            results: [{ index: 0, status: 'failed' }, { index: 1 }],
          });
          const served =
            mode === 'await'
              ? world.ran.map(({ context }) => context.organizationId)
              : world.jobs.map(
                  ({ data }) =>
                    (data.systemRun as { input: Row }).input.organizationId,
                );
          expect(served).toEqual([OTHER_ORG]);
        },
      );

      it.each([
        ['names no organization', undefined, 'item 1 requires organizationId'],
        ['names an unknown one', 'org-3', 'organization org-3 is unavailable'],
        ['names a deleted one', OTHER_ORG, 'organization org-2 is unavailable'],
      ])(
        'starts nothing when an item %s',
        async (_what, organizationId, message) => {
          const world = createWorld();
          world.register(child, perOrganization([ORG, organizationId]));
          world.table('organization')[1].isDeleted = true;

          await expect(world.run('parent')).rejects.toThrow(message);

          expect(world.ran).toEqual([]);
          expect(world.runs()).toHaveLength(1);
        },
      );

      it.each([
        ['a customer owns', { organizationId: ORG, userId: PERSON }],
        ['was deleted', { isDeleted: true }],
        ['is not a hidden one', { metadata: {} }],
      ])('refuses a parent workflow that %s', async (_what, columns) => {
        const world = createWorld();
        world.register(child, chain('parent', [step('write')]));
        const { provenance } = await world.run('parent');
        Object.assign(world.table('workflow')[0], columns);

        // Past the engine, which refuses such a graph as well.
        const attempt = world.executors.get('workflow.for-each-tenant')?.(
          {
            config: {
              childWorkflowId: 'child',
              items: [{ organizationId: OTHER_ORG }],
            },
            id: 'fan-out',
            inputs: [],
            label: 'Fan out',
            type: 'genfeedAction',
          },
          new Map(),
          {
            executionId: provenance.executionId,
            organizationId: ORG,
            runId: 'run-1',
            userId: PERSON,
            workflowId: provenance.workflowId,
            workflowVersionId: 'version-1',
          },
        );

        await expect(attempt).rejects.toThrow(
          'requires a hidden system workflow parent',
        );
        expect(world.runs()).toHaveLength(1);
      });
    });

    describe('from a version a customer saved', () => {
      /** A customer's workflow with two saved versions; the first is pinned. */
      const addCustomerWorkflow = (
        world: World,
        pinnedNodes = [step('draft', 'item'), step('polish')],
      ) => {
        world.insert('workflow', {
          currentVersionId: 'version-2',
          id: 'customer-workflow',
          label: 'My workflow',
          metadata: {},
          organizationId: ORG,
          status: WorkflowStatus.ACTIVE,
          userId: PERSON,
        });
        for (const [version, nodes] of [
          [1, pinnedNodes],
          [2, [step('changed-later')]],
        ] as const) {
          const { contentHash, graph, inputSchema } =
            buildWorkflowVersionDefinition(
              chain('saved', [...nodes]).definition,
            );
          world.insert('workflowVersion', {
            contentHash,
            graph,
            id: `version-${version}`,
            inputSchema,
            organizationId: ORG,
            userId: PERSON,
            version,
            workflowId: 'customer-workflow',
          });
        }
      };
      const pinned = (parameters: Row = {}) =>
        chain('parent', [
          forEach({
            childWorkflowId: 'customer-workflow',
            childWorkflowVersionId: 'version-1',
            items: ['a', 'b'],
            ...parameters,
          }),
        ]);

      it('runs exactly that version for every item', async () => {
        const world = createWorld();
        addCustomerWorkflow(world);
        world.register(pinned());

        const { provenance, result } = await world.run('parent');

        const [, first, second] = world.runs();
        expect(world.ran.map(({ node }) => node)).toEqual([
          'draft',
          'polish',
          'draft',
          'polish',
        ]);
        expect([first, second]).toMatchObject(
          ['a', 'b'].map((item, index) => ({
            idempotencyKey: expect.stringMatching(/^workflow-for-each:/),
            inputValues: { item },
            metadata: {
              childWorkflowVersionId: 'version-1',
              parentExecutionId: provenance.executionId,
              parentNodeId: 'fan-out',
              workflowForEachIndex: index,
            },
            organizationId: ORG,
            userId: PERSON,
            workflowId: 'customer-workflow',
            workflowVersionId: 'version-1',
          })),
        );
        expect(first.idempotencyKey).not.toBe(second.idempotencyKey);
        expect(result).toMatchObject({
          results: [
            {
              provenance: {
                executionId: first.id,
                workflowId: 'customer-workflow',
                workflowLabel: 'My workflow',
              },
              result: { from: 'polish' },
            },
            { result: { from: 'polish' } },
          ],
        });
      });

      it('does not count a run that still waits as a failure', async () => {
        const world = createWorld();
        const wait = { ...step('wait'), type: 'delay' as never };
        addCustomerWorkflow(world, [step('render', 'item'), wait, step('use')]);
        world.register(pinned({ failureMode: 'collect-unless-all-failed' }));

        const { result } = await world.run('parent');

        const [, first, second] = world.runs();
        expect([first.status, second.status]).toEqual(['RUNNING', 'RUNNING']);
        expect(world.ran.map(({ node }) => node)).toEqual(['render', 'render']);
        expect(result).toMatchObject({
          count: 2,
          results: [
            {
              index: 0,
              provenance: { executionId: first.id },
              result: { status: 'running' },
            },
            {
              index: 1,
              provenance: { executionId: second.id },
              result: { status: 'running' },
            },
          ],
        });
      });

      it('names the failed run next to the reason', async () => {
        const world = createWorld();
        addCustomerWorkflow(world);
        world.register(pinned({ failureMode: 'collect' }));
        world.onStep = async ({ input }) => {
          if (input.item === 'a') throw new Error('Item refused');
          return {};
        };

        const { result } = await world.run('parent');

        expect(result).toMatchObject({
          results: [
            {
              error: expect.stringContaining('Item refused'),
              executionId: world.runs()[1].id,
              status: 'failed',
            },
            { index: 1, result: {} },
          ],
        });
      });
    });
  });

  describe('work that belongs to a module', () => {
    const NO_NODES: string[] = [];

    describe.each<
      [SystemWorkflowGraphDefinition, OrganizationModuleId, string[]]
    >([
      [buildVisualProjectWorkflowDefinition(), 'motion', NO_NODES],
      [buildCampaignDmWorkflowDefinition(), 'messages', ['finalize-target']],
      [buildCampaignDmBatchWorkflowDefinition(), 'messages', NO_NODES],
      [buildCampaignReplyWorkflowDefinition(), 'messages', ['finalize-target']],
      [buildCampaignReplyBatchWorkflowDefinition(), 'messages', NO_NODES],
      [buildCampaignReplyPreviewWorkflowDefinition(), 'messages', NO_NODES],
      [
        buildReplyBotOrganizationWorkflowDefinition(),
        'messages',
        ['finalize-organization'],
      ],
      [buildReplyBotWorkflowDefinition(), 'messages', ['finalize-bot']],
      [
        buildReplyBotContentWorkflowDefinition(),
        'messages',
        ['finalize-content'],
      ],
      [buildReplyBotDmWorkflowDefinition(), 'messages', ['finalize-dm']],
      [buildReplyBotTestWorkflowDefinition(), 'messages', ['finalize-test']],
      [
        buildAuthorReplyDraftWorkflowDefinition(),
        'messages',
        ['finalize-draft'],
      ],
      [buildAuthorReplySendWorkflowDefinition(), 'messages', ['finalize-send']],
      [buildReplyInboundWorkflowDefinition(), 'messages', ['finalize-inbound']],
      [buildReplyPostWatchWorkflowDefinition(), 'messages', ['finalize-watch']],
      [buildClipperFactoryWorkflowDefinition(), 'clipper', NO_NODES],
      [buildClipperGenerationWorkflowDefinition(), 'clipper', NO_NODES],
      [buildClipperGenerationChildWorkflowDefinition(), 'clipper', NO_NODES],
      [
        buildClipperContinuityWorkflowDefinition(),
        'clipper',
        ['persist-continuity-report'],
      ],
      [buildClipperContinuityQaWorkflowDefinition(), 'clipper', NO_NODES],
      [buildScopedTrendTaskWorkflowDefinition(), 'discovery', NO_NODES],
      [
        buildSocialSourceHistoryImportWorkflowDefinition(),
        'discovery',
        NO_NODES,
      ],
      [
        buildSocialSourceOwnAccountResyncItemWorkflowDefinition(),
        'discovery',
        NO_NODES,
      ],
      [buildTwitterSearchWorkflowDefinition(), 'discovery', NO_NODES],
      [buildTwitterDraftWorkflowDefinition(), 'discovery', ['parse-drafts']],
      [buildTwitterPublishWorkflowDefinition(), 'publishing', NO_NODES],
      [buildRssSourceWorkflowDefinition(), 'publishing', ['finalize-source']],
      [buildRssItemWorkflowDefinition(), 'publishing', ['finalize-item']],
      [
        buildTelegramDistributionWorkflowDefinition(),
        'publishing',
        ['finalize-delivery'],
      ],
    ])('$canonicalId', (graph, moduleId, finishing) => {
      const { canonicalId } = graph;
      const createModuleWorld = () => {
        const world = createWorld();
        world.register(graph);
        if (graph.failureWorkflowCanonicalId)
          world.register(buildVisualProjectFailureWorkflowDefinition());
        return world;
      };

      it.each<[string, (world: World) => Promise<unknown>]>([
        ['started', (world) => world.start(canonicalId)],
        ['queued', (world) => world.enqueue(canonicalId)],
        [
          'resumed',
          (world) =>
            world.runner.runWithRegisteredWorkflowModule(
              // What a caller claims about the module does not count.
              world.request(canonicalId, {
                metadata: { organizationModule: 'playground' },
              }),
              async () => world.onStep({ node: 'resumed' } as never),
            ),
        ],
      ])(`is not %s while ${moduleId} is off`, async (_how, attempt) => {
        const world = createModuleWorld();
        world.switchOff(moduleId);
        const resumed: string[] = [];
        world.onStep = async ({ node }) => resumed.push(node);

        await expect(attempt(world)).rejects.toMatchObject(SWITCHED_OFF);

        expect(resumed).toEqual([]);
        expectNothingStarted(world);
      });

      it(`is queued as ${moduleId} work, whatever else is off`, async () => {
        const world = createModuleWorld();
        world.switchOffAllBut(moduleId);

        await world.enqueue(canonicalId);

        expect(world.jobs).toMatchObject([
          {
            data: {
              organizationModuleContext: { moduleId, organizationId: ORG },
            },
          },
        ]);
      });

      it('only records what it already did once the module goes off', async () => {
        const world = createModuleWorld();
        const steps = graph.definition.nodes.flatMap((node) => {
          const { actionId } = node.data.config as { actionId?: string };
          return actionId ? [{ actionId, id: node.id }] : [];
        });
        const done: string[] = [];
        for (const actionId of new Set(steps.map((node) => node.actionId))) {
          if (!world.executors.has(actionId))
            world.runner.registerAction(actionId, ({ provenance }) =>
              done.push(String(provenance.nodeId)),
            );
        }

        await world.runner.runWithRegisteredWorkflowModule(
          world.request(canonicalId),
          async () => {
            world.switchOff(moduleId);
            for (const { actionId, id } of steps) {
              const attempt = world.executors.get(actionId)?.(
                {
                  config: { actionId },
                  id,
                  inputs: [],
                  label: id,
                  type: 'genfeedAction',
                },
                new Map(),
                {
                  executionId: 'run-1',
                  organizationId: ORG,
                  runId: 'run-1',
                  userId: PERSON,
                  workflowId: 'workflow-1',
                  workflowVersionId: 'version-1',
                },
              );
              if (finishing.includes(id)) await attempt;
              else await expect(attempt).rejects.toMatchObject(SWITCHED_OFF);
            }
          },
        );

        expect(done).toEqual(finishing);
      });
    });

    it('checks the module again before every step of a run', async () => {
      const world = createWorld();
      world.register(
        chain('inbox', [step('send'), step('send-more')], {
          organizationModule: 'messages',
        }),
      );
      world.onStep = async () => {
        world.switchOff('messages');
        return {};
      };

      const { execution } = await world.start('inbox');

      expect(world.ran.map(({ node }) => node)).toEqual(['send']);
      expect(execution.status).toBe('FAILED');
    });

    it('still records the outcome of what was sent before the module went off', async () => {
      const world = createWorld();
      world.register(
        chain('inbox', [step('send'), step('record')], {
          moduleCompletionNodeIds: ['record'],
          organizationModule: 'messages',
        }),
      );
      world.onStep = async ({ node }) => {
        world.switchOff('messages');
        return { from: node };
      };

      const { result } = await world.run('inbox');

      expect(result).toEqual({ from: 'record' });
      await expect(world.run('inbox')).rejects.toMatchObject(SWITCHED_OFF);
      expect(world.runs()).toHaveLength(1);
    });

    it('gives a child none of the exceptions of its parent', async () => {
      const world = createWorld();
      world.register(
        chain('child', [step('record')]),
        chain(
          'inbox',
          [
            step('send'),
            starter('workflow.run-child', 'hand-over', {
              childWorkflowId: 'child',
            }),
            step('record'),
          ],
          {
            moduleCompletionNodeIds: ['hand-over', 'record'],
            organizationModule: 'messages',
          },
        ),
      );
      world.onStep = async () => {
        world.switchOff('messages');
        return {};
      };

      const { execution } = await world.start('inbox');

      expect(world.ran.map(({ node }) => node)).toEqual(['send']);
      expect(execution.status).toBe('FAILED');
    });

    it('works under its own module when other work calls it', async () => {
      const world = createWorld();
      world.register(
        chain('inbox', [step('send')], { organizationModule: 'messages' }),
      );

      const after = await runWithOrganizationModule(
        { moduleId: 'publishing', organizationId: ORG },
        async () => {
          await world.run('inbox');
          return getOrganizationModuleExecutionContext();
        },
      );

      expect(world.ran[0].module).toEqual({
        moduleId: 'messages',
        organizationId: ORG,
      });
      expect(after).toEqual({ moduleId: 'publishing', organizationId: ORG });
    });

    it('refuses a step for another organization than the one it was allowed for', async () => {
      const world = createWorld();
      world.register(chain('report', [step('write')]));

      await expect(
        runWithOrganizationModule(
          { moduleId: 'publishing', organizationId: OTHER_ORG },
          () => world.run('report'),
        ),
      ).rejects.toThrow('does not match its tenant');

      expect(world.ran).toEqual([]);
    });

    it('refuses a module that does not exist', async () => {
      const world = createWorld();
      world.register(
        chain('report', [step('write')], {
          organizationModule: 'toString' as never,
        }),
      );

      await expect(world.run('report')).rejects.toThrow(
        'Invalid code-owned system workflow module',
      );

      expectNothingStarted(world);
    });
  });

  describe('resuming a stored run under its module', () => {
    const stored = {
      executionId: 'run-1',
      organizationId: ORG,
      workflowId: 'workflow-1',
    };
    const hiddenMetadata = (canonicalId: string) => ({
      [SYSTEM_WORKFLOW_METADATA_KEY]: buildHiddenSystemWorkflowMetadata({
        canonicalId,
      }),
      sourceType: HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
    });
    const platform = {
      organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
      userId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
    };
    const customer = { organizationId: ORG, userId: PERSON };
    /** A paused run; both owners are the customer unless told otherwise. */
    const createStoredWorld = ({
      canonicalId = 'inbox',
      owner = customer,
      run = {},
      version = {},
      workflow = {},
    }: {
      canonicalId?: string;
      owner?: typeof customer;
      run?: Row;
      version?: Row;
      workflow?: Row;
    } = {}) => {
      const world = createWorld();
      world.register(
        chain('inbox', [step('send')], { organizationModule: 'messages' }),
        chain('maintenance', [step('tidy')]),
      );
      world.insert('workflow', {
        ...owner,
        id: 'workflow-1',
        metadata: hiddenMetadata(canonicalId),
        ...workflow,
      });
      world.insert('workflowVersion', {
        ...owner,
        id: 'version-1',
        workflowId: 'workflow-1',
        ...version,
      });
      world.insert('workflowExecution', {
        id: 'run-1',
        organizationId: ORG,
        result: {},
        workflowId: 'workflow-1',
        workflowVersionId: 'version-1',
        ...run,
      });
      const resumed: unknown[] = [];
      return Object.assign(world, {
        resume: (input: Partial<typeof stored> = {}) =>
          world.runner.runWithStoredWorkflowModule(
            { ...stored, ...input },
            async () => {
              resumed.push(getOrganizationModuleExecutionContext() ?? null);
              return 'resumed';
            },
          ),
        resumed,
      });
    };

    it('treats a customer workflow as Workflows, even one that poses as a platform one', async () => {
      const world = createStoredWorld();

      expect(await world.resume()).toBe('resumed');
      world.switchOff('automation');
      await expect(world.resume()).rejects.toMatchObject(SWITCHED_OFF);

      expect(world.resumed).toEqual([
        { moduleId: 'automation', organizationId: ORG },
      ]);
    });

    it('takes the module of a platform workflow from the code', async () => {
      const world = createStoredWorld({ owner: platform });

      expect(await world.resume()).toBe('resumed');
      world.switchOff('messages');
      await expect(world.resume()).rejects.toMatchObject(SWITCHED_OFF);

      expect(world.resumed).toEqual([
        { moduleId: 'messages', organizationId: ORG },
      ]);
    });

    it('resumes platform maintenance without any module', async () => {
      const world = createStoredWorld({
        canonicalId: 'maintenance',
        owner: platform,
        run: { organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID },
      });
      world.switchOff('automation');

      await world.resume({ organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID });

      expect(world.resumed).toEqual([null]);
    });

    const UNAVAILABLE = 'Stored workflow module ownership is unavailable';
    it.each<[string, Parameters<typeof createStoredWorld>[0], string]>([
      [
        'of another organization',
        { run: { organizationId: OTHER_ORG } },
        UNAVAILABLE,
      ],
      ['of another workflow', { run: { workflowId: 'other' } }, UNAVAILABLE],
      ['that was deleted', { run: { isDeleted: true } }, UNAVAILABLE],
      [
        'without its version',
        { run: { workflowVersionId: 'gone' } },
        UNAVAILABLE,
      ],
      ['whose workflow is gone', { workflow: { id: 'other' } }, UNAVAILABLE],
      [
        'whose workflow was deleted',
        { workflow: { isDeleted: true } },
        UNAVAILABLE,
      ],
      [
        'whose version belongs to another organization',
        { version: { organizationId: OTHER_ORG } },
        UNAVAILABLE,
      ],
      [
        'whose version belongs to another person',
        { version: { userId: 'other' } },
        UNAVAILABLE,
      ],
      [
        'whose workflow another organization owns',
        { owner: { organizationId: OTHER_ORG, userId: 'owner-2' } },
        UNAVAILABLE,
      ],
      [
        'whose workflow another organization passes off as a platform one',
        { owner: { ...platform, organizationId: OTHER_ORG } },
        UNAVAILABLE,
      ],
      [
        'whose platform workflow a person owns',
        { owner: { ...platform, userId: PERSON } },
        UNAVAILABLE,
      ],
      [
        'whose platform workflow is not a hidden one',
        { owner: platform, workflow: { metadata: {} } },
        UNAVAILABLE,
      ],
      [
        'whose platform workflow is no longer in the code',
        { canonicalId: 'removed', owner: platform },
        'Unknown system workflow: removed',
      ],
    ])('refuses a run %s', async (_what, options, message) => {
      const world = createStoredWorld(options);

      await expect(world.resume()).rejects.toThrow(message);

      expect(world.resumed).toEqual([]);
    });

    it('refuses a version that was saved for another workflow', async () => {
      const world = createStoredWorld({
        run: { workflowId: 'workflow-2' },
      });

      await expect(world.resume({ workflowId: 'workflow-2' })).rejects.toThrow(
        UNAVAILABLE,
      );

      expect(world.resumed).toEqual([]);
    });

    it.each(['executionId', 'organizationId', 'workflowId'] as const)(
      'refuses a job without %s before it reads anything',
      async (field) => {
        const world = createStoredWorld();
        const queries: string[] = [];
        world.onQuery = (statement) => queries.push(statement);

        await expect(world.resume({ [field]: ' ' })).rejects.toThrow(
          'requires execution ownership',
        );

        expect(queries).toEqual([]);
        expect(world.resumed).toEqual([]);
      },
    );

    it('does not resume when the owner cannot be read', async () => {
      const world = createStoredWorld();
      world.onQuery = () => {
        throw new Error('database down');
      };

      await expect(world.resume()).rejects.toThrow('database down');

      expect(world.resumed).toEqual([]);
    });
  });

  describe('checking the code when the server starts', () => {
    it('accepts workflows whose steps, children and clean-up all exist', () => {
      const world = createWorld();
      world.register(
        chain('child', [step('work')]),
        chain('clean-up', [step('tidy')]),
        chain(
          'parent',
          [
            forEach({ childWorkflowId: 'child' }),
            starter('workflow.run-child', 'one', { childWorkflowId: 'child' }),
          ],
          { failureWorkflowCanonicalId: 'clean-up' },
        ),
      );

      expect(() => world.runner.onApplicationBootstrap()).not.toThrow();
      expect(world.runner.getWorkflow('parent')?.label).toBe('Label of parent');
      expect(world.runner.getWorkflow('unknown')).toBeUndefined();
    });

    it('names every step nobody can do', () => {
      const world = createWorld();
      world.register(
        chain('second', [starter('videoStitch', 'join', {})]),
        chain('first', [step('write'), starter('videoQa', 'check', {})]),
      );

      expect(() => world.runner.onApplicationBootstrap()).toThrow(
        'System workflow action executors missing: first:videoQa, second:videoStitch',
      );
    });

    it.each([
      'workflow.for-each',
      'workflow.for-each-tenant',
      'workflow.run-child',
    ])('names a child that %s cannot start', (actionId) => {
      const world = createWorld();
      world.register(
        chain('parent', [
          starter(actionId, 'fan-out', { childWorkflowId: 'unknown' }),
        ]),
      );

      expect(() => world.runner.onApplicationBootstrap()).toThrow(
        'System workflow child definitions missing: parent:fan-out:unknown',
      );
    });

    it('leaves a child that is only known at run time to the run', () => {
      const world = createWorld();
      world.register(chain('parent', [forEach({ items: [] })]));

      expect(() => world.runner.onApplicationBootstrap()).not.toThrow();
    });

    it('names a clean-up that does not exist', () => {
      const world = createWorld();
      world.register(
        chain('report', [step('write')], {
          failureWorkflowCanonicalId: 'clean-up',
        }),
      );

      expect(() => world.runner.onApplicationBootstrap()).toThrow(
        'System workflow failure definitions missing: report:clean-up',
      );
    });

    it.each<[string, Partial<SystemWorkflowGraphDefinition>, string]>([
      ['has no such result step', { resultNodeId: 'absent' }, 'does not exist'],
      [
        'cleans up after itself',
        { failureWorkflowCanonicalId: 'report' },
        'Invalid code-owned system workflow failure definition',
      ],
      [
        'names an empty clean-up',
        { failureWorkflowCanonicalId: ' ' },
        'Invalid code-owned system workflow failure definition',
      ],
      [
        'finishes with a step it does not have',
        {
          moduleCompletionNodeIds: ['absent'],
          organizationModule: 'messages',
        },
        'Invalid code-owned system workflow completion nodes',
      ],
      [
        'has a finishing step but no module',
        { moduleCompletionNodeIds: ['write'] },
        'Invalid code-owned system workflow completion nodes',
      ],
    ])('refuses a workflow that %s', (_what, options, message) => {
      const { runner } = createWorld();

      expect(() =>
        runner.registerWorkflow(chain('report', [step('write')], options)),
      ).toThrow(message);

      expect(runner.getWorkflow('report')).toBeUndefined();
    });

    it('refuses a second workflow or action under a name in use', () => {
      const { runner } = createWorld();
      runner.registerWorkflow(chain('report', [step('write')]));

      expect(() =>
        runner.registerWorkflow(chain('report', [step('other')])),
      ).toThrow('Duplicate system workflow definition: report');
      expect(() =>
        runner.registerAction('workflow.collect-output', () => null),
      ).toThrow('Duplicate Genfeed action definition: workflow.collect-output');
      expect(runner.getWorkflow('report')?.resultNodeId).toBe('write');
    });

    it('refuses an action that is not in the registry', () => {
      const { runner } = createWorld();

      expect(() => runner.registerAction('made.up', () => null)).toThrow(
        'Unknown Genfeed action: made.up',
      );
    });
  });
});
