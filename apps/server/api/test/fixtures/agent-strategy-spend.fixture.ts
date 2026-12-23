import { randomUUID } from 'node:crypto';
import {
  BUDGETED_WORKFLOW_ID,
  SPEND_RUN_METADATA_KEY,
  SPEND_STRATEGY_METADATA_KEY,
} from '@api/collections/agent-strategies/services/agent-strategy-daily-spend.util';
import { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import type { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { SYSTEM_WORKFLOW_PRINCIPAL_ID } from '@api/collections/workflows/system-workflow.contract';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { AgentRuntimeService } from '@api/services/agent-runtime/agent-runtime.service';
import {
  CreditReservationStatus,
  CreditTransactionCategory,
} from '@genfeedai/contracts';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import {
  type Prisma,
  PrismaClient,
  toPrismaJson,
  WorkflowExecutionStatus,
} from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';

interface RunInput {
  strategy?: string;
  status?: WorkflowExecutionStatus;
  budget?: number;
  metadata?: Record<string, unknown>;
  /** The run's stored request, besides its budget. */
  request?: Record<string, unknown>;
  isDeleted?: boolean;
  idempotencyKey?: string;
}

interface ChargeInput {
  run?: string;
  category?: CreditTransactionCategory;
  createdAt?: Date;
  metadata?: { strategyBudgetAttribution: { strategyId: string } };
}

interface StrategyInput {
  brandId?: string;
  policies?: Prisma.InputJsonObject;
}

/**
 * Real rows for the agent credit limits. It needs an isolated, fully migrated
 * database. Every test gets fresh ids and rows are not cleaned up.
 */
export class AgentStrategySpendFixture {
  readonly database: PrismaClient;
  organizationId = '';
  userId = '';
  strategyId = '';
  private billingAccountId = '';
  private workflowId = '';
  private versionId = '';

  constructor(private readonly connectionString: string) {
    this.database = new PrismaClient({
      adapter: new PrismaPg({ connectionString }),
    });
  }

  async seed(): Promise<void> {
    const suffix = randomUUID();
    this.organizationId = `org-${suffix}`;
    this.userId = `user-${suffix}`;
    this.billingAccountId = `billing-${suffix}`;
    this.workflowId = `workflow-${suffix}`;
    this.versionId = `version-${suffix}`;
    const { database, organizationId, userId, versionId, workflowId } = this;
    await database.user.create({ data: { handle: userId, id: userId } });
    await database.organization.create({
      data: {
        id: organizationId,
        label: organizationId,
        slug: organizationId,
        userId,
      },
    });
    await database.billingAccount.create({
      data: { id: this.billingAccountId },
    });
    // A workflow and its current version reference each other, so one
    // statement has to insert both.
    await database.$executeRaw`
      WITH workflow AS (
        INSERT INTO workflows (id, label, "userId", "organizationId", "currentVersionId", "updatedAt")
        VALUES (${workflowId}, 'Agent turn', ${userId}, ${organizationId}, ${versionId}, now())
        RETURNING id
      )
      INSERT INTO workflow_versions (id, "workflowId", "organizationId", "userId", version, graph, "contentHash")
      SELECT ${versionId}, id, ${organizationId}, ${userId}, 1,
             '{"nodes":[],"edges":[]}'::jsonb, ${workflowId}
      FROM workflow`;
    this.strategyId = await this.createStrategy();
  }

  async createStrategy(
    config: Prisma.InputJsonObject = { dailyCreditBudget: 100 },
    { brandId, policies }: StrategyInput = {},
  ): Promise<string> {
    const strategy = await this.database.agentStrategy.create({
      data: {
        brandId,
        config,
        organizationId: this.organizationId,
        policies,
        userId: this.userId,
      },
    });
    return strategy.id;
  }

  async createBrand(): Promise<string> {
    const id = randomUUID();
    await this.database.brand.create({
      data: {
        description: 'Brand',
        id,
        label: id,
        organizationId: this.organizationId,
        slug: id,
        userId: this.userId,
      },
    });
    return id;
  }

  async setGovernance(creditGovernance: {
    agentDailyCreditCap?: number;
    brandDailyCreditCap?: number;
  }): Promise<void> {
    await this.database.organizationSetting.create({
      data: {
        agentPolicy: { creditGovernance },
        organizationId: this.organizationId,
      },
    });
  }

  async createRun(input: RunInput = {}): Promise<string> {
    const run = await this.database.workflowExecution.create({
      data: {
        idempotencyKey: input.idempotencyKey,
        isDeleted: input.isDeleted ?? false,
        organizationId: this.organizationId,
        result: toPrismaJson({
          inputValues: {
            request: {
              ...input.request,
              ...(input.budget === undefined
                ? {}
                : { creditBudget: input.budget }),
            },
          },
          metadata: {
            ...(input.strategy ? { strategyId: input.strategy } : {}),
            ...input.metadata,
          },
        }),
        status: input.status ?? WorkflowExecutionStatus.COMPLETED,
        userId: this.userId,
        workflowId: this.workflowId,
        workflowVersionId: this.versionId,
      },
    });
    return run.id;
  }

  /** Makes the runs' workflow the server's own, as the agent turn's is. */
  async useSystemWorkflow(): Promise<void> {
    const id = SYSTEM_WORKFLOW_PRINCIPAL_ID;
    const { database } = this;
    await database.user.createMany({
      data: [{ handle: id, id }],
      skipDuplicates: true,
    });
    await database.organization.createMany({
      data: [{ id, label: id, slug: id, userId: id }],
      skipDuplicates: true,
    });
    await database.workflow.updateMany({
      data: { organizationId: id },
      where: {
        id: this.workflowId,
        isDeleted: false,
        organizationId: this.organizationId,
      },
    });
  }

  /** A helper turn given part of another run's budget. */
  createHelper(parent: string, input: RunInput = {}): Promise<string> {
    return this.createRun({
      ...input,
      metadata: {
        canonicalId: BUDGETED_WORKFLOW_ID,
        [SPEND_RUN_METADATA_KEY]: parent,
        [SPEND_STRATEGY_METADATA_KEY]: this.strategyId,
      },
    });
  }

  async setStatus(run: string, status: WorkflowExecutionStatus): Promise<void> {
    await this.database.workflowExecution.updateMany({
      data: { status },
      where: { id: run, isDeleted: false, organizationId: this.organizationId },
    });
  }

  readRun(id: string) {
    return this.database.workflowExecution.findFirstOrThrow({
      where: { id, isDeleted: false, organizationId: this.organizationId },
    });
  }

  async grantedBudget(id: string): Promise<number | undefined> {
    const { result } = await this.readRun(id);
    return (result as { inputValues: { request: { creditBudget?: number } } })
      .inputValues.request.creditBudget;
  }

  async charge(amount: number, input: ChargeInput = {}): Promise<void> {
    await this.database.creditTransaction.create({
      data: {
        amount,
        category: input.category ?? CreditTransactionCategory.DEDUCT,
        createdAt: input.createdAt,
        metadata: input.metadata,
        organizationId: this.organizationId,
        workflowExecutionId: input.run,
      },
    });
  }

  /** Settled spend of a finished run of the strategy. */
  async spend(
    amount: number,
    strategy = this.strategyId,
    createdAt?: Date,
  ): Promise<void> {
    await this.charge(amount, {
      createdAt,
      run: await this.createRun({ strategy }),
    });
  }

  async hold(amount: number, run: string): Promise<void> {
    await this.database.creditReservation.create({
      data: {
        amount,
        billingAccountId: this.billingAccountId,
        expiresAt: new Date(Date.now() + 60_000),
        idempotencyKey: randomUUID(),
        organizationId: this.organizationId,
        status: CreditReservationStatus.RESERVED,
        workflowExecutionId: run,
      },
    });
  }

  async storedConfig(id = this.strategyId): Promise<Record<string, unknown>> {
    const row = await this.database.agentStrategy.findFirstOrThrow({
      where: { id, isDeleted: false, organizationId: this.organizationId },
    });
    return row.config as Record<string, unknown>;
  }

  spendService(): AgentStrategySpendService {
    return new AgentStrategySpendService(asPrismaService(this.database), {
      get: (key: string) =>
        key === 'DATABASE_URL' ? this.connectionString : undefined,
    });
  }

  /**
   * The runtime service against real rows. The queue is stood in for by the row
   * an enqueue writes, after a database pause long enough for a racing start to
   * overtake it if nothing held it back.
   */
  runtime(): AgentRuntimeService {
    const workflowRunner = {
      enqueueWorkflow: async (request: {
        idempotencyKey?: string;
        inputValues: { request: { creditBudget?: number } };
        metadata: { strategyId: string };
      }) => {
        const existing = request.idempotencyKey
          ? await this.database.workflowExecution.findFirst({
              where: {
                idempotencyKey: request.idempotencyKey,
                isDeleted: false,
                organizationId: this.organizationId,
              },
            })
          : null;
        if (existing) return { executionId: existing.id };
        await this.database.$executeRaw`SELECT pg_sleep(0.2)`;
        return {
          executionId: await this.createRun({
            budget: request.inputValues.request.creditBudget,
            idempotencyKey: request.idempotencyKey,
            status: WorkflowExecutionStatus.PENDING,
            strategy: request.metadata.strategyId,
          }),
        };
      },
    };
    const ignore = () => undefined;
    return new AgentRuntimeService(
      { error: ignore, log: ignore, warn: ignore } as never,
      {} as AgentThreadsService,
      workflowRunner as unknown as SystemWorkflowRunnerService,
      this.spendService(),
      asPrismaService(this.database),
    );
  }

  /** What campaigns, events and schedules all call to start a run. */
  start(
    input: {
      strategyId?: string;
      creditBudget?: number;
      clientRequestId?: string;
    } = {},
  ) {
    return this.runtime().startTurn({
      creditBudget: input.creditBudget,
      dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
      label: 'Run',
      metadata: input.clientRequestId
        ? { clientRequestId: input.clientRequestId }
        : {},
      objective: 'Draft a post',
      organizationId: this.organizationId,
      strategyId: input.strategyId ?? this.strategyId,
      threadId: 'thread-1',
      userId: this.userId,
    });
  }
}
