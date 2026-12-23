import { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import { isStrategyEnabled } from '@api/collections/agent-strategies/services/agent-strategy-schedule-actor.util';
import { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { type AgentEventRun, AgentEventRunStatus } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import {
  AGENT_EVENT_RUN_ACTION_ID,
  AGENT_EVENT_RUN_MAX_WAIT_MS,
  AGENT_EVENT_RUN_WAIT_GRACE_MS,
} from './agent-event-run.constants';

/** Waiting events looked at per agent and sweep, oldest first. */
const WAITING_PAGE_SIZE = 100;

const UNRESUMABLE_WAIT_ERROR =
  "The event waited 24 hours for the agent's credits, and its workflow could not be resumed to finish the step.";

type WaitingRun = Pick<
  AgentEventRun,
  'createdAt' | 'id' | 'organizationId' | 'workflowExecutionId'
>;

/**
 * Wakes the workflow runs whose event waits for an agent's credits (#14337).
 *
 * The wait is only rows: a WAITING `AgentEventRun` and an open workflow run. A
 * platform sweep calls this every minute, and a run is resumed only when its
 * step has something to decide. The step itself decides, so a wake that comes
 * too early or twice starts nothing.
 */
@Traced()
@Injectable()
export class AgentEventWaitService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly strategies: AgentStrategiesService,
    private readonly spend: AgentStrategySpendService,
    private readonly executions: WorkflowExecutionsService,
    private readonly queue: WorkflowExecutionQueueService,
    private readonly logger: LoggerService,
  ) {}

  async wakeWaitingEvents(): Promise<void> {
    // tenant-scope-ignore: platform sweep over every tenant's waiting events; each agent is handled with its own organizationId
    // sql-risk-audit: ignore unbounded-read -- one group per agent that has an event waiting right now
    const agents = await this.prisma.agentEventRun.groupBy({
      by: ['organizationId', 'strategyId'],
      where: { isDeleted: false, status: AgentEventRunStatus.WAITING },
    });
    for (const { organizationId, strategyId } of agents) {
      try {
        await this.wakeAgentEvents(organizationId, strategyId);
      } catch (error: unknown) {
        this.logger.error('Failed to wake the waiting events of an agent', {
          error,
          organizationId,
          strategyId,
        });
      }
    }
  }

  private async wakeAgentEvents(
    organizationId: string,
    strategyId: string,
  ): Promise<void> {
    const waiting = await this.prisma.agentEventRun.findMany({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        createdAt: true,
        id: true,
        organizationId: true,
        workflowExecutionId: true,
      },
      take: WAITING_PAGE_SIZE,
      where: scopedWhere(organizationId, {
        status: AgentEventRunStatus.WAITING,
        strategyId,
      }),
    });
    const live = await this.dropEndedRuns(organizationId, waiting);
    if (live.length === 0) return;

    const waitedMs = (run: WaitingRun) => Date.now() - run.createdAt.getTime();
    const isOver = (run: WaitingRun) =>
      waitedMs(run) >= AGENT_EVENT_RUN_MAX_WAIT_MS;
    const { isEveryWaitOver, hasFreeCredits } = await this.readAgent(
      organizationId,
      strategyId,
    );
    const next = hasFreeCredits ? live.find((run) => !isOver(run)) : undefined;
    for (const run of live) {
      if (
        waitedMs(run) >=
        AGENT_EVENT_RUN_MAX_WAIT_MS + AGENT_EVENT_RUN_WAIT_GRACE_MS
      ) {
        await this.closeUnresumableRun(run);
      } else if (isEveryWaitOver || isOver(run) || run === next) {
        await this.resume(run);
      }
    }
  }

  /** A disabled or deleted agent, or one with nothing left today, ends every wait. */
  private async readAgent(
    organizationId: string,
    strategyId: string,
  ): Promise<{ hasFreeCredits: boolean; isEveryWaitOver: boolean }> {
    const strategy = await this.strategies.findOneById(
      strategyId,
      organizationId,
    );
    if (!strategy || !isStrategyEnabled(strategy.isActive, strategy.config)) {
      return { hasFreeCredits: false, isEveryWaitOver: true };
    }
    const creditState = await this.spend.readCreditState(
      organizationId,
      strategyId,
    );
    return {
      hasFreeCredits: creditState === 'free',
      isEveryWaitOver: creditState === 'used_up',
    };
  }

  /** A run that was cancelled, deleted or finished no longer waits. */
  private async dropEndedRuns(
    organizationId: string,
    waiting: WaitingRun[],
  ): Promise<WaitingRun[]> {
    const executions = await this.prisma.workflowExecution.findMany({
      select: { id: true, workflow: { select: { isDeleted: true } } },
      take: WAITING_PAGE_SIZE,
      where: scopedWhere(organizationId, {
        id: { in: waiting.flatMap((run) => run.workflowExecutionId ?? []) },
        status: WorkflowExecutionStatus.RUNNING,
      }),
    });
    const running = new Set<string>();
    for (const execution of executions) {
      if (execution.workflow.isDeleted) {
        await this.executions.cancelExecution(execution.id, organizationId);
      } else {
        running.add(execution.id);
      }
    }
    const isLive = (run: WaitingRun) =>
      run.workflowExecutionId !== null && running.has(run.workflowExecutionId);
    await this.endWaits(
      organizationId,
      waiting.filter((run) => !isLive(run)),
    );
    return waiting.filter(isLive);
  }

  private async resume(run: WaitingRun): Promise<void> {
    const { organizationId, workflowExecutionId } = run;
    if (!workflowExecutionId) return;
    const [execution, step] = await Promise.all([
      this.executions.findOne({ id: workflowExecutionId, organizationId }),
      this.prisma.workflowExecutionNodeResult.findFirst({
        select: { nodeId: true },
        where: {
          executionId: workflowExecutionId,
          nodeType: AGENT_EVENT_RUN_ACTION_ID,
          organizationId,
          status: WorkflowExecutionStatus.RUNNING,
        },
      }),
    ]);
    if (!execution || !step) {
      // The step settled without its row: nothing is waiting any more.
      await this.endWaits(organizationId, [run]);
      return;
    }
    const metadata = execution.metadata ?? {};
    await this.queue.queueWaitingNodeWakeUp({
      executionId: execution.id,
      nodeId: step.nodeId,
      organizationId,
      triggerEvent: {
        data: execution.inputValues ?? {},
        organizationId,
        platform:
          typeof metadata.platform === 'string' ? metadata.platform : 'manual',
        type:
          typeof metadata.triggerType === 'string'
            ? metadata.triggerType
            : 'manual',
        userId: execution.userId,
      },
      userId: execution.userId,
      workflowId: String(execution.workflowId),
    });
  }

  /** No wait outlives its limit, even where the run itself cannot go on. */
  private async closeUnresumableRun(run: WaitingRun): Promise<void> {
    if (run.workflowExecutionId) {
      await this.executions.completeExecution(
        run.workflowExecutionId,
        run.organizationId,
        UNRESUMABLE_WAIT_ERROR,
      );
    }
    await this.endWaits(run.organizationId, [run]);
  }

  private async endWaits(
    organizationId: string,
    runs: WaitingRun[],
  ): Promise<void> {
    if (runs.length === 0) return;
    await this.prisma.agentEventRun.updateMany({
      data: { status: AgentEventRunStatus.FAILED },
      where: scopedWhere(organizationId, {
        id: { in: runs.map((run) => run.id) },
        status: AgentEventRunStatus.WAITING,
      }),
    });
  }
}
