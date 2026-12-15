import { lockAgentStrategy } from '@api/collections/agent-strategies/services/agent-strategies.service';
import type { ProactiveDispatchOwnership } from '@api/collections/workflows/services/agent-autopilot-dispatch-lock.util';
import { scopedWhere } from '@api/index';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { RecordingCommit } from '@api/services/activity-recording/activity-recording.types';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ActivityKey,
  ActivitySource,
  AgentRunFrequency,
} from '@genfeedai/contracts';
import { type Prisma, toPrismaJson } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

type PausableAgentStrategy = {
  brandId?: string;
  id: string;
  label?: string;
  organizationId: string;
  userId: string;
};

function readConfig(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Owns when an agent runs next, including the pause while credits are low. */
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
        : frequency === AgentRunFrequency.EVERY_6_HOURS
          ? 6 * 60
          : frequency === AgentRunFrequency.TWICE_DAILY
            ? 12 * 60
            : 24 * 60;
    return new Date(Date.now() + minutes * 60 * 1000).toISOString();
  }

  /**
   * Keeps the agent switched on and scheduled, so the next run after a top-up
   * resumes by itself. The owner hears about it once per pause.
   */
  async pauseForLowCredits(
    strategy: PausableAgentStrategy,
    frequency: AgentRunFrequency | undefined,
    ownership?: ProactiveDispatchOwnership,
  ): Promise<void> {
    const nextRunAt = this.resolveNextRunAt(frequency);
    const pausedAt = new Date().toISOString();
    let isNewPause = false;
    let commit: RecordingCommit | undefined;

    await this.updateLockedConfig(
      strategy.id,
      strategy.organizationId,
      (existingConfig, isActive) => {
        if (!isActive) return null;
        isNewPause = !existingConfig.pauseReason;
        return existingConfig.pauseReason
          ? { ...existingConfig, nextRunAt }
          : {
              ...existingConfig,
              nextRunAt,
              pausedAt,
              pauseReason: 'insufficient_credits',
            };
      },
      ownership,
      async (transaction) => {
        if (!isNewPause) return;
        const recorded = await this.activityRecorder.recordInTransaction(
          transaction,
          {
            alert: {
              deduplicationKey: `${ActivityKey.AGENT_PAUSED_LOW_CREDITS}/${strategy.id}/${pausedAt}`,
              payload: { strategyId: strategy.id },
              source: { id: strategy.id, type: 'agent_strategy' },
            },
            brandId: strategy.brandId ?? null,
            data: { strategyId: strategy.id },
            entityId: strategy.id,
            entityModel: 'AgentStrategy',
            key: ActivityKey.AGENT_PAUSED_LOW_CREDITS,
            organizationId: strategy.organizationId,
            source: ActivitySource.AGENT_RUN,
            userId: strategy.userId,
            value: strategy.label,
          },
        );
        commit = recorded.commit;
      },
    );

    if (commit) await this.activityRecorder.afterCommit(commit);
  }

  async resumeAfterLowCredits(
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
        data: { config: toPrismaJson(config) },
        where: scopedWhere(organizationId, { id: strategyId }),
      });
      await afterUpdate?.(transaction);
    });
  }
}
