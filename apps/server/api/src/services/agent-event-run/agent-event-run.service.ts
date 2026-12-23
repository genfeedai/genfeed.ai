import { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import { AgentDailyCreditLimitError } from '@api/collections/agent-strategies/services/agent-strategy-daily-spend.util';
import { isStrategyEnabled } from '@api/collections/agent-strategies/services/agent-strategy-schedule-actor.util';
import { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import { isPrismaUniqueConstraintError } from '@api/collections/shared/slug-allocation.util';
import { runSerializableWithRetry } from '@api/collections/workflows/utils/serializable-retry.util';
import { requireAgentType } from '@api/services/agent-campaign/content-engine-parsing.util';
import { AgentRuntimeService } from '@api/services/agent-runtime/agent-runtime.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import {
  type AgentEventRun,
  AgentEventRunStatus,
  type Prisma,
} from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';
import {
  AGENT_EVENT_RUN_CLAIM_LEASE_MS,
  AGENT_EVENT_RUN_MAX_WAIT_MS,
  AGENT_EVENT_RUN_WINDOW_MS,
  AGENT_EVENT_WAITING_REASON,
} from './agent-event-run.constants';
import type {
  AgentEventClaim,
  AgentEventClaimInput,
  AgentEventContentGate,
  AgentEventRunOutcome,
  AgentEventRunRequest,
} from './agent-event-run.types';
import {
  buildAgentEventKey,
  buildAgentEventObjective,
  isWaitingAgentEventOutput,
  resolveAgentEventDailyCap,
} from './agent-event-run.util';

function isWaitOver(run: AgentEventRun, now: Date = new Date()): boolean {
  return (
    run.status === AgentEventRunStatus.WAITING &&
    now.getTime() - run.createdAt.getTime() >= AGENT_EVENT_RUN_MAX_WAIT_MS
  );
}

/** Another delivery started this event, is starting it, or waits with it. */
function isHeldByAnother(run: AgentEventRun, now: Date): boolean {
  switch (run.status) {
    case AgentEventRunStatus.STARTED:
      return true;
    case AgentEventRunStatus.WAITING:
      return !isWaitOver(run, now);
    case AgentEventRunStatus.CLAIMED:
      return (
        now.getTime() - run.claimedAt.getTime() < AGENT_EVENT_RUN_CLAIM_LEASE_MS
      );
    case AgentEventRunStatus.FAILED:
      return false;
  }
}

/**
 * The same workflow run left this row waiting. A resumed step also takes back a
 * claim its own earlier pass died holding: the workflow lets one pass run a
 * step at a time, and the runtime answers a repeated request with the run it
 * already opened.
 */
function isOwnUnfinishedRun(
  run: AgentEventRun,
  request: AgentEventRunRequest,
  event: AgentEventClaimInput,
): boolean {
  return (
    run.workflowExecutionId === request.workflowExecutionId &&
    (run.status === AgentEventRunStatus.WAITING ||
      (event.isResumed && run.status === AgentEventRunStatus.CLAIMED))
  );
}

/**
 * Starts a hired content agent's run from a workflow trigger event (#10897).
 *
 * The event only ever supplies the text the agent is asked about. Which agent
 * runs, as whom, for which brand, with which tools and budget, and whether the
 * result may publish all come from the strategy and the workflow's own step.
 * Every event for an agent takes one `AgentEventRun` row first: that row is
 * what makes a replayed event start nothing, and the rows of the last day are
 * the agent's cap on event-started runs.
 *
 * An event whose agent has its credits held by runs in progress waits (#14337).
 * Its row says WAITING and the step stays open in the workflow run, which keeps
 * the event's text in its own stored inputs. Each time the run resumes, the
 * step comes back here and everything but the paid content check is decided
 * again.
 */
@Traced()
@Injectable()
export class AgentEventRunService {
  private contentGate: AgentEventContentGate | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly strategies: AgentStrategiesService,
    private readonly agentRuntime: AgentRuntimeService,
    private readonly spend: AgentStrategySpendService,
    private readonly logger: LoggerService,
  ) {}

  /** Bound by the module that owns the injection classifier; absent, the fence alone applies. */
  bindContentGate(gate: AgentEventContentGate): void {
    this.contentGate = gate;
  }

  async runForEvent(
    request: AgentEventRunRequest,
  ): Promise<AgentEventRunOutcome> {
    const ownRun = await this.findResumedRun(request);
    const strategy = await this.strategies.findOneById(
      request.strategyId,
      request.organizationId,
    );
    const agentLabel = strategy?.label ?? 'The agent';
    if (!strategy || !isStrategyEnabled(strategy.isActive, strategy.config)) {
      await this.endWait(request.organizationId, ownRun);
      throw new BadRequestException(
        strategy
          ? `${agentLabel} is disabled. Enable it or choose another agent.`
          : 'The agent chosen for this step no longer exists. Choose another agent.',
      );
    }
    if (ownRun && isWaitOver(ownRun)) {
      await this.endWait(request.organizationId, ownRun);
      return { reason: 'wait_expired', started: false };
    }
    // Checked before the content gate, which costs money itself. The runtime
    // decides again when it starts the turn.
    const creditState = await this.spend.readCreditState(
      request.organizationId,
      request.strategyId,
    );
    if (creditState === 'used_up') {
      await this.endWait(request.organizationId, ownRun);
      return { reason: 'budget_reached', started: false };
    }

    const arrivedAt = ownRun?.createdAt ?? new Date();
    const eventKey = buildAgentEventKey({ ...request, now: arrivedAt });
    // Only text the gate cleared is ever left waiting, so it is asked once.
    if (!ownRun && (await this.isWithheld(request, eventKey))) {
      return { reason: 'event_withheld', started: false };
    }

    const claim = await this.claim(request, {
      arrivedAt,
      eventKey,
      hasFreeCredits: creditState === 'free',
      isResumed: ownRun !== null,
    });
    switch (claim.kind) {
      case 'duplicate':
        return { reason: 'duplicate_event', started: false };
      case 'capped':
        return { reason: 'daily_cap_reached', started: false };
      case 'waiting':
        return { reason: AGENT_EVENT_WAITING_REASON, started: false };
      case 'claimed':
        return this.startClaimedRun(request, strategy, {
          eventKey,
          runId: claim.runId,
        });
    }
  }

  private async startClaimedRun(
    request: AgentEventRunRequest,
    strategy: NonNullable<
      Awaited<ReturnType<AgentStrategiesService['findOneById']>>
    >,
    claim: { eventKey: string; runId: string },
  ): Promise<AgentEventRunOutcome> {
    const agentLabel = strategy.label ?? 'The agent';
    try {
      const handle = await this.agentRuntime.startTurn({
        agentType: requireAgentType(strategy.agentType),
        autonomyMode: strategy.autonomyMode,
        brandId: strategy.brandId ?? undefined,
        creditBudget: strategy.dailyCreditBudget || undefined,
        dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
        label: `Event run: ${agentLabel}`,
        metadata: {
          clientRequestId: `agent-event:${request.strategyId}:${claim.eventKey}`,
          dispatchedBy: 'workflow_event',
          dispatchedStrategyId: request.strategyId,
          workflowExecutionId: request.workflowExecutionId,
          workflowId: request.workflowId,
        },
        model: strategy.model ?? undefined,
        objective: buildAgentEventObjective(request),
        organizationId: request.organizationId,
        strategyId: request.strategyId,
        threadTitle: `${agentLabel} · event`,
        userId: request.userId,
      });
      await this.prisma.agentEventRun.updateMany({
        data: {
          agentExecutionId: handle.executionId,
          status: AgentEventRunStatus.STARTED,
          threadId: handle.threadId,
        },
        where: scopedWhere(request.organizationId, { id: claim.runId }),
      });
      return {
        agentExecutionId: handle.executionId,
        started: true,
        threadId: handle.threadId,
      };
    } catch (error: unknown) {
      if (error instanceof AgentDailyCreditLimitError) {
        return this.settleRefusedStart(request, claim.runId);
      }
      await this.releaseClaim(request.organizationId, claim.runId);
      throw error;
    }
  }

  /** Another run took the credits between the check and the start. */
  private async settleRefusedStart(
    request: AgentEventRunRequest,
    runId: string,
  ): Promise<AgentEventRunOutcome> {
    const creditState = await this.spend.readCreditState(
      request.organizationId,
      request.strategyId,
    );
    if (creditState === 'used_up') {
      await this.releaseClaim(request.organizationId, runId);
      return { reason: 'budget_reached', started: false };
    }
    await this.prisma.agentEventRun.updateMany({
      data: { status: AgentEventRunStatus.WAITING },
      where: scopedWhere(request.organizationId, {
        id: runId,
        status: AgentEventRunStatus.CLAIMED,
      }),
    });
    return { reason: AGENT_EVENT_WAITING_REASON, started: false };
  }

  private async isWithheld(
    request: AgentEventRunRequest,
    eventKey: string,
  ): Promise<boolean> {
    if (!this.contentGate) return false;
    return this.contentGate.isWithheld({
      content: request.eventText,
      eventKey,
      executionId: request.workflowExecutionId,
      organizationId: request.organizationId,
      strategyId: request.strategyId,
      userId: request.userId,
    });
  }

  /**
   * The row this very step left waiting, or null when it has not waited. The
   * step's stored result is the proof: it says "waiting" only after the content
   * gate cleared this step's text.
   */
  private async findResumedRun(
    request: AgentEventRunRequest,
  ): Promise<AgentEventRun | null> {
    const step = await this.prisma.workflowExecutionNodeResult.findFirst({
      select: { output: true },
      where: {
        executionId: request.workflowExecutionId,
        nodeId: request.workflowNodeId,
        organizationId: request.organizationId,
      },
    });
    if (!isWaitingAgentEventOutput(step?.output)) return null;
    // sql-risk-audit: ignore unbounded-read -- one workflow run's rows for one agent, bounded by its graph's node count.
    const runs = await this.prisma.agentEventRun.findMany({
      where: scopedWhere(request.organizationId, {
        strategyId: request.strategyId,
        workflowExecutionId: request.workflowExecutionId,
      }),
    });
    // An event without an id is keyed by its day of arrival, not today's.
    return (
      runs.find(
        (run) =>
          run.eventKey ===
          buildAgentEventKey({ ...request, now: run.createdAt }),
      ) ?? null
    );
  }

  /** Stops waiting without a run; the event can be delivered again. */
  private async endWait(
    organizationId: string,
    run: AgentEventRun | null,
  ): Promise<void> {
    if (!run) return;
    await this.prisma.agentEventRun.updateMany({
      data: { status: AgentEventRunStatus.FAILED },
      where: scopedWhere(organizationId, {
        id: run.id,
        status: AgentEventRunStatus.WAITING,
      }),
    });
  }

  /**
   * One transaction decides whether this delivery owns the event: not already
   * started or waiting, not held by a live claim, and the agent still under its
   * cap. A failed claim, or one whose lease ran out, is taken over in place.
   *
   * An owned event waits when the agent has no credits free, or when an event
   * that arrived earlier is still waiting. A waiting row takes no place under
   * the cap; the cap is checked here again when the row is claimed to start.
   *
   * Two deliveries at once can both find no row. Postgres then reports the
   * loser's insert as a unique violation, not always as a serialization
   * failure, so the loser claims again and reads the row the winner committed.
   */
  async claim(
    request: AgentEventRunRequest,
    event: AgentEventClaimInput,
  ): Promise<AgentEventClaim> {
    try {
      return await this.claimOnce(request, event);
    } catch (error: unknown) {
      if (!isPrismaUniqueConstraintError(error)) {
        throw error;
      }
      return this.claimOnce(request, event);
    }
  }

  private claimOnce(
    request: AgentEventRunRequest,
    event: AgentEventClaimInput,
  ): Promise<AgentEventClaim> {
    const now = new Date();
    const cap = resolveAgentEventDailyCap(request.dailyCap);
    return runSerializableWithRetry(this.prisma, async (tx) => {
      const existing = await tx.agentEventRun.findFirst({
        where: scopedWhere(request.organizationId, {
          eventKey: event.eventKey,
          strategyId: request.strategyId,
        }),
      });
      const isOwn =
        existing !== null && isOwnUnfinishedRun(existing, request, event);
      if (existing && !isOwn && isHeldByAnother(existing, now)) {
        return { kind: 'duplicate' };
      }

      // Counted by when a run was claimed, not by when its event arrived: an
      // event that waited starts its run up to a day after it came.
      const active = await tx.agentEventRun.count({
        where: scopedWhere(request.organizationId, {
          claimedAt: {
            gte: new Date(now.getTime() - AGENT_EVENT_RUN_WINDOW_MS),
          },
          ...(existing ? { id: { not: existing.id } } : {}),
          status: {
            in: [AgentEventRunStatus.CLAIMED, AgentEventRunStatus.STARTED],
          },
          strategyId: request.strategyId,
        }),
      });
      if (active >= cap) {
        if (isOwn) {
          await tx.agentEventRun.update({
            data: { status: AgentEventRunStatus.FAILED },
            where: scopedWhere(request.organizationId, { id: existing.id }),
          });
        }
        return { kind: 'capped' };
      }

      const isStarting =
        event.hasFreeCredits &&
        !(await this.hasEarlierWait(tx, request, event, now));
      const fields = {
        claimedAt: now,
        status: isStarting
          ? AgentEventRunStatus.CLAIMED
          : AgentEventRunStatus.WAITING,
        workflowExecutionId: request.workflowExecutionId,
        workflowId: request.workflowId ?? null,
        ...(isOwn ? {} : { createdAt: event.arrivedAt }),
      };
      const run = existing
        ? await tx.agentEventRun.update({
            data: fields,
            where: scopedWhere(request.organizationId, { id: existing.id }),
          })
        : await tx.agentEventRun.create({
            data: {
              ...fields,
              eventKey: event.eventKey,
              organizationId: request.organizationId,
              strategyId: request.strategyId,
            },
          });
      return isStarting
        ? { kind: 'claimed', runId: run.id }
        : { kind: 'waiting' };
    });
  }

  /** Events start in the order they arrived, so a new one cannot pass a waiting one. */
  private async hasEarlierWait(
    tx: Prisma.TransactionClient,
    request: AgentEventRunRequest,
    event: AgentEventClaimInput,
    now: Date,
  ): Promise<boolean> {
    const earlier = await tx.agentEventRun.findFirst({
      select: { id: true },
      where: scopedWhere(request.organizationId, {
        createdAt: {
          gt: new Date(now.getTime() - AGENT_EVENT_RUN_MAX_WAIT_MS),
          lt: event.arrivedAt,
        },
        eventKey: { not: event.eventKey },
        status: AgentEventRunStatus.WAITING,
        strategyId: request.strategyId,
      }),
    });
    return earlier !== null;
  }

  /** A claim whose turn never started goes back to FAILED so the event can be delivered again. */
  private async releaseClaim(
    organizationId: string,
    runId: string,
  ): Promise<void> {
    try {
      await this.prisma.agentEventRun.updateMany({
        data: { status: AgentEventRunStatus.FAILED },
        where: scopedWhere(organizationId, {
          id: runId,
          status: AgentEventRunStatus.CLAIMED,
        }),
      });
    } catch (error: unknown) {
      this.logger.warn('Failed to release an agent event claim', {
        error: error instanceof Error ? error.message : String(error),
        runId,
      });
    }
  }
}
