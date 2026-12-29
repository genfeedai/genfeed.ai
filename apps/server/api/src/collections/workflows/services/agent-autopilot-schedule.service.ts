import { lockAgentStrategy } from '@api/collections/agent-strategies/services/agent-strategy-config-lock.util';
import type { ProactiveDispatchOwnership } from '@api/collections/workflows/services/agent-autopilot-dispatch-lock.util';
import { scopedWhere } from '@api/index';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type {
  ActivityAlertOptions,
  RecordingCommit,
} from '@api/services/activity-recording/activity-recording.types';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ActivityKey,
  ActivitySource,
  AgentRunFrequency,
} from '@genfeedai/contracts';
import type { AgentStrategyPauseReason } from '@genfeedai/contracts/interfaces';
import { getAgentRunIntervalMinutes } from '@genfeedai/helpers/automation/schedule-occurrences.helper';
import { Prisma, toPrismaJson } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

type PausableAgentStrategy = {
  brandId?: string;
  id: string;
  label?: string;
  organizationId: string;
  userId: string;
};

/**
 * What a pause does, tells, and whom: the alert policy of its key, and the
 * owner. A switched-off agent waits for somebody to turn it back on.
 */
const PAUSES: Record<
  AgentStrategyPauseReason,
  {
    alert(label: string): ActivityAlertOptions;
    isSwitchedOff: boolean;
    key: ActivityKey;
  }
> = {
  brand_access_lost: {
    alert: (label) => ({
      channels: ['in_app'],
      isOwnerAlerted: true,
      payload: {
        failure: {
          recovery:
            'Give it back, then turn the agent back on: it stays off until you do.',
          summary: 'The person it runs for lost access to its brand.',
          title: `Agent paused: ${label}`,
        },
      },
    }),
    isSwitchedOff: true,
    key: ActivityKey.AGENT_RUN_FAILED,
  },
  insufficient_credits: {
    alert: () => ({}),
    isSwitchedOff: false,
    key: ActivityKey.AGENT_PAUSED_LOW_CREDITS,
  },
};

function readConfig(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Owns when an agent runs next, including the pause until it can run again. */
@Traced()
@Injectable()
export class AgentAutopilotScheduleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activityRecorder: ActivityRecorderService,
  ) {}

  async scheduleNextRun(
    strategyId: string,
    organizationId: string,
    frequency: AgentRunFrequency | undefined,
    retryInMinutes?: number,
    ownership?: ProactiveDispatchOwnership,
  ): Promise<void> {
    const nextRunAt = this.resolveNextRunAt(frequency, retryInMinutes);
    await this.updateLockedConfig(
      strategyId,
      organizationId,
      (existingConfig, isActive) => ({
        ...existingConfig,
        nextRunAt: isActive ? nextRunAt : null,
      }),
      ownership,
    );
  }

  private resolveNextRunAt(
    frequency: AgentRunFrequency | undefined,
    retryInMinutes?: number,
  ): string {
    const minutes =
      retryInMinutes && retryInMinutes > 0
        ? retryInMinutes
        : getAgentRunIntervalMinutes(frequency);
    return new Date(Date.now() + minutes * 60 * 1000).toISOString();
  }

  /**
   * Without credits the agent stays on and scheduled, so it resumes by itself
   * after a top-up. Without its brand it is switched off, as a workflow schedule
   * is. Whoever can fix it hears about it once per pause.
   */
  async pause(
    strategy: PausableAgentStrategy,
    pauseReason: AgentStrategyPauseReason,
    frequency: AgentRunFrequency | undefined,
    ownership?: ProactiveDispatchOwnership,
  ): Promise<void> {
    const { alert: buildAlert, isSwitchedOff, key } = PAUSES[pauseReason];
    const nextRunAt = isSwitchedOff ? null : this.resolveNextRunAt(frequency);
    const pausedAt = new Date().toISOString();
    let isNewPause = false;
    let commit: RecordingCommit | undefined;

    await this.updateLockedConfig(
      strategy.id,
      strategy.organizationId,
      (existingConfig, isActive) => {
        if (!isActive) return null;
        isNewPause =
          isSwitchedOff || existingConfig.pauseReason !== pauseReason;
        return isNewPause
          ? { ...existingConfig, nextRunAt, pausedAt, pauseReason }
          : { ...existingConfig, nextRunAt };
      },
      ownership,
      async (transaction) => {
        if (!isNewPause) return;
        const alert = buildAlert(strategy.label ?? 'Untitled agent');
        const recorded = await this.activityRecorder.recordInTransaction(
          transaction,
          {
            alert: {
              ...alert,
              deduplicationKey: `${key}/${strategy.id}/${pausedAt}`,
              payload: { ...alert.payload, strategyId: strategy.id },
              source: { id: strategy.id, type: 'agent_strategy' },
            },
            brandId: strategy.brandId ?? null,
            data: { strategyId: strategy.id },
            entityId: strategy.id,
            entityModel: 'AgentStrategy',
            key,
            organizationId: strategy.organizationId,
            source: ActivitySource.AGENT_RUN,
            userId: strategy.userId,
            value: strategy.label,
          },
        );
        commit = recorded.commit;
      },
      isSwitchedOff,
    );

    if (commit) await this.activityRecorder.afterCommit(commit);
  }

  async resume(
    strategyId: string,
    organizationId: string,
    ownership?: ProactiveDispatchOwnership,
  ): Promise<void> {
    await this.updateLockedConfig(
      strategyId,
      organizationId,
      (existingConfig) => ({
        ...existingConfig,
        pausedAt: null,
        pauseReason: null,
      }),
      ownership,
    );
  }

  /** Rewrites the stored config under the strategy lock; null leaves it as is. */
  private async updateLockedConfig(
    strategyId: string,
    organizationId: string,
    change: (
      config: Record<string, unknown>,
      isActive: boolean,
    ) => Record<string, unknown> | null,
    ownership?: ProactiveDispatchOwnership,
    afterUpdate?: (transaction: Prisma.TransactionClient) => Promise<void>,
    isSwitchedOff = false,
  ): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      await lockAgentStrategy(transaction, strategyId);
      ownership?.assertOwned();
      const record = await transaction.agentStrategy.findFirst({
        where: scopedWhere(organizationId, { id: strategyId }),
        select: { config: true, isActive: true },
      });
      ownership?.assertOwned();
      if (!record) return;
      const config = change(readConfig(record.config), record.isActive);
      if (!config) return;
      await ownership?.verifyOwned();
      await transaction.agentStrategy.update({
        data: {
          config: toPrismaJson(config),
          // A strategy taken out of service keeps no actor.
          ...(isSwitchedOff
            ? { isActive: false, scheduleInitiatingActor: Prisma.DbNull }
            : {}),
        },
        where: scopedWhere(organizationId, { id: strategyId }),
      });
      await afterUpdate?.(transaction);
    });
  }
}
