import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { WorkflowCoreExecutorRegistrarService } from '@api/collections/workflows/services/workflow-core-executor-registrar.service';
import { WorkflowEngineAdapterService } from '@api/collections/workflows/services/workflow-engine-adapter.service';
import type { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import type { WorkflowEngineExecutorRegistryService } from '@api/collections/workflows/services/workflow-engine-executor-registry.service';
import type { EnqueueSystemWorkflowOptions } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import type { WorkflowTrendPublishExecutorRegistrarService } from '@api/collections/workflows/services/workflow-trend-publish-executor-registrar.service';
import { SYSTEM_WORKFLOW_METADATA_KEY } from '@api/collections/workflows/system-workflow.contract';
import {
  type RunSystemWorkflowInput,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import {
  WORKFLOW_ENGINE_ADAPTER,
  WORKFLOW_EXECUTOR,
} from '@api/collections/workflows/workflows.tokens';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type {
  InMemoryTablesOptions,
  Row,
} from '@api/shared/testing/in-memory-tables';
import {
  ORGANIZATION_MODULES,
  type OrganizationModuleId,
} from '@genfeedai/contracts/constants';
import type { WorkflowEngine } from '@genfeedai/workflows/engine';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ModuleRef } from '@nestjs/core';

/** What the database knows about the tables a system workflow runs on. */
export const SYSTEM_WORKFLOW_TABLES = {
  computed: {
    workflow: ({ metadata }: Row): Row => {
      const { [SYSTEM_WORKFLOW_METADATA_KEY]: system } = (metadata ??
        {}) as Record<string, Row | undefined>;
      return { systemWorkflowCanonicalId: system?.canonicalId ?? null };
    },
  },
  relations: {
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
  },
  unique: {
    workflowExecution: ['organizationId', 'idempotencyKey'],
    workflowNodeClaim: ['executionId', 'nodeId'],
  },
} as const satisfies InMemoryTablesOptions;

interface RuntimeTables {
  insert: (table: string, columns: Row) => Row;
  rows: (table: string) => readonly Row[];
}

/** One workflow waiting in the queue, as the service asked for it. */
interface QueuedSystemWorkflow {
  id: string;
  input: RunSystemWorkflowInput;
  options: EnqueueSystemWorkflowOptions;
}

/**
 * The system workflow runner on in-memory tables: the runner, the engine and
 * its admission, the executor, the run records and the module access are the
 * real ones, so a graph runs with its branches, children and contracts as in
 * production. The queue is a fake that keeps its jobs until `runQueued`.
 */
export function createSystemWorkflowRuntime(
  prisma: PrismaService,
  { insert, rows }: RuntimeTables,
) {
  const logger = createMockLogger();
  const flags: Record<string, boolean> = Object.fromEntries(
    Object.values(ORGANIZATION_MODULES).map(({ platformFlagKey }) => [
      platformFlagKey,
      true,
    ]),
  );
  const queued: QueuedSystemWorkflow[] = [];
  const queue = {
    queueSystemWorkflow: async (
      input: RunSystemWorkflowInput,
      id: string,
      options: EnqueueSystemWorkflowOptions,
    ) => {
      queued.push({ id, input, options });
      return id;
    },
  } as unknown as WorkflowExecutionQueueService;
  const moduleAccess = new OrganizationModuleAccessService(
    prisma,
    {
      isSubscriptionGatedFresh: async () => false,
    } as unknown as ConstructorParameters<
      typeof OrganizationModuleAccessService
    >[1],
    {
      getFeatureSettingsState: async () => ({
        isResolved: true,
        settings: { flags },
      }),
    } as unknown as ConstructorParameters<
      typeof OrganizationModuleAccessService
    >[2],
  );
  const unused = <Service>(): Service => ({}) as unknown as Service;
  const executions = new WorkflowExecutionsService(
    prisma,
    logger,
    {
      emitExecutionOutcome: async () => undefined,
    } as unknown as ConstructorParameters<typeof WorkflowExecutionsService>[2],
    {
      afterCommit: async () => undefined,
      recordInTransaction: async () => ({ commit: null }),
    } as unknown as ConstructorParameters<typeof WorkflowExecutionsService>[3],
    unused(),
    unused(),
  );
  const adapter = new WorkflowEngineAdapterService(
    logger,
    {
      // Conditions and delays; no graph of these specs uses the brand steps.
      register: (engine: WorkflowEngine) =>
        new WorkflowCoreExecutorRegistrarService(
          {
            wrapEngineExecutor: () => async () => ({}),
          } as unknown as WorkflowEngineExecutorHelperService,
          logger,
        ).register(engine),
    } as unknown as WorkflowEngineExecutorRegistryService,
    {
      applyScheduledDigestCharge: async () => undefined,
    } as unknown as WorkflowTrendPublishExecutorRegistrarService,
  );
  const executor = new WorkflowExecutorService(
    prisma,
    logger,
    adapter,
    executions,
    queue,
  );
  const services = new Map<unknown, unknown>([
    [OrganizationModuleAccessService, moduleAccess],
    [WORKFLOW_ENGINE_ADAPTER, adapter],
    [WORKFLOW_EXECUTOR, executor],
    [WorkflowExecutionQueueService, queue],
    [WorkflowExecutionsService, executions],
  ]);
  const runner = new SystemWorkflowRunnerService(prisma, {
    get: (token: unknown) => services.get(token),
  } as unknown as ModuleRef);
  runner.onModuleInit();

  return {
    /** Where a registrar adds the steps its graphs run. */
    adapter,
    /** Answers the one SQL statement of a run: it stores a step's result. */
    answerSql: ({ values = [] }: { values?: unknown[] }): Row[] => {
      const [, nodeId, nodeType, status, , output, error] = values;
      const { 12: executionId } = values;
      const result = {
        error,
        nodeType,
        output: output ? JSON.parse(String(output)) : null,
        status,
      };
      const known = rows('workflowExecutionNodeResult').find(
        (row) => row.executionId === executionId && row.nodeId === nodeId,
      );
      if (known) Object.assign(known, result);
      else
        insert('workflowExecutionNodeResult', {
          ...result,
          executionId,
          nodeId,
        });
      return [{ id: executionId, progress: 0 }];
    },
    queue,
    queued,
    runner,
    /** A worker takes every queued workflow and runs it to its end. */
    runQueued: async (): Promise<void> => {
      for (const { input } of queued.splice(0)) await runner.runWorkflow(input);
    },
    switchModule: (moduleId: OrganizationModuleId, isOn: boolean): void => {
      flags[ORGANIZATION_MODULES[moduleId].platformFlagKey] = isOn;
    },
  };
}
