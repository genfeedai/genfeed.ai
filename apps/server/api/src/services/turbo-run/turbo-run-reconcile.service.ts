import { CreditReservationService } from '@api/collections/credits/services/credit-reservation.service';
import { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import { WorkflowGenerationBillingService } from '@api/collections/credits/services/workflow-generation-billing.service';
import { scopedWhere } from '@api/index';
import {
  TURBO_RUN_LEASE_STALE_MS,
  TURBO_RUN_MAX_RESUME_ATTEMPTS,
  TURBO_RUN_QUEUE_PICKUP_STALE_MS,
  TURBO_RUN_RECONCILE_SWEEP_LIMIT,
  TURBO_RUN_SETTLEMENT_SHORTFALL_SWEEP_LIMIT,
} from '@api/services/turbo-run/turbo-run.constants';
import {
  resolveTurboRunItems,
  type TurboRunConfig,
} from '@api/services/turbo-run/turbo-run.types';
import { TurboRunCreditsService } from '@api/services/turbo-run/turbo-run-credits.service';
import {
  turboRunItemRowsReadArgs,
  writeTurboRunJsonAndItemRows,
} from '@api/services/turbo-run/turbo-run-item-rows';
import { TurboRunReviewService } from '@api/services/turbo-run/turbo-run-review.service';
import { toPrismaTurboRunStatus } from '@api/services/turbo-run/turbo-run-status-prisma.mapper';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  TargetExecutionState,
  TurboRunItemStatus,
  TurboRunStatus,
} from '@genfeedai/contracts';
import { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** A run whose run died and which the sweep wants handed back to the queue. */
export type StrandedTurboRun = {
  turboRunId: string;
  organizationId: string;
  /** How many previous runs already gave up on this run. */
  resumeCount: number;
  userId: string;
};

/**
 * Finds runs whose run disappeared.
 *
 * Before run processing moved onto BullMQ it ran as an in-process promise in
 * the API: an API reload mid-run left the row PROCESSING with nothing alive
 * to finish it, and nothing that could see it was stuck. Queueing fixes the
 * common case — BullMQ redelivers a stalled job — but a run can still be
 * orphaned by an enqueue that never landed, or by a job dropped after its
 * retries. This sweep is the backstop for both.
 *
 * It reads across organizations by design: it is a platform maintenance sweep,
 * not a tenant-facing query, and every result carries its own `organizationId`
 * so downstream work stays scoped.
 */
@Traced()
@Injectable()
export class TurboRunReconcileService {
  private reviewSweepCursor?: string;
  private strandedSweepCursor?: { createdAt: Date; id: string };
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly creditsService: TurboRunCreditsService,
    private readonly reservationService: CreditReservationService,
    private readonly generationBilling: GenerationBillingService,
    private readonly workflowGenerationBilling: WorkflowGenerationBillingService,
    private readonly reviewService: TurboRunReviewService,
  ) {}

  /**
   * Return runs that should be re-enqueued, and fail out the ones that have
   * burned through their resume budget.
   *
   * Two shapes are stranded:
   * - **PROCESSING with a stale lease** — a run claimed it and died. Every item
   *   persist bumps `updatedAt`, so a lease older than `TURBO_RUN_LEASE_STALE_MS`
   *   means no live run is touching it.
   * - **PENDING with `queuedAt` set but never picked up** — the run was
   *   handed to the queue and the job was lost. `queuedAt` is what keeps the
   *   sweep from auto-starting runs that were deliberately created and not
   *   run.
   *
   * A run can stay stranded across ticks (its job is still waiting, or cannot
   * be queued), so each tick reads on from the last one and wraps around.
   */
  async findStrandedTurboRuns(
    limit: number = TURBO_RUN_RECONCILE_SWEEP_LIMIT,
  ): Promise<StrandedTurboRun[]> {
    await this.expireAutonomousReviews(limit);
    const now = Date.now();
    const leaseStaleBefore = new Date(now - TURBO_RUN_LEASE_STALE_MS);
    const pickupStaleBefore = new Date(now - TURBO_RUN_QUEUE_PICKUP_STALE_MS);
    const cursor = this.strandedSweepCursor;

    // tenant-scope-ignore: platform maintenance sweep — it must see stranded runs across every organization, and each result carries its own organizationId so all downstream work stays scoped
    const candidates = await this.prisma.turboRun.findMany({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        config: true,
        createdAt: true,
        id: true,
        organizationId: true,
        status: true,
        userId: true,
      },
      take: limit,
      where: {
        OR: [
          {
            status: toPrismaTurboRunStatus(TurboRunStatus.PROCESSING),
            updatedAt: { lt: leaseStaleBefore },
          },
          {
            config: { not: Prisma.DbNull, path: ['queuedAt'] },
            status: toPrismaTurboRunStatus(TurboRunStatus.PENDING),
            updatedAt: { lt: pickupStaleBefore },
          },
        ],
        // A keyset, not a Prisma cursor: a resumed row leaves this filter.
        ...(cursor
          ? {
              AND: [
                {
                  OR: [
                    { createdAt: { gt: cursor.createdAt } },
                    {
                      AND: [
                        { createdAt: cursor.createdAt },
                        { id: { gt: cursor.id } },
                      ],
                    },
                  ],
                },
              ],
            }
          : {}),
        isDeleted: false,
      },
    });
    this.strandedSweepCursor =
      candidates.length === limit ? candidates.at(-1) : undefined;

    const stranded: StrandedTurboRun[] = [];

    for (const candidate of candidates) {
      const config = (candidate.config ?? {}) as TurboRunConfig;

      // The JSON-path filter above already excludes never-queued PENDING rows;
      // re-check in code so the guarantee does not rest on filter semantics.
      if (
        candidate.status === toPrismaTurboRunStatus(TurboRunStatus.PENDING) &&
        !config.queuedAt
      ) {
        continue;
      }

      const resumeCount = config.resumeCount ?? 0;
      if (resumeCount >= TURBO_RUN_MAX_RESUME_ATTEMPTS) {
        try {
          await this.failExhaustedTurboRun({
            turboRunId: candidate.id,
            organizationId: candidate.organizationId,
            resumeCount,
            userId: candidate.userId,
          });
        } catch (error: unknown) {
          // One broken row must not stop the rest of the sweep.
          this.logger.error(
            `Turbo run ${candidate.id} could not be failed out`,
            error,
            {
              turboRunId: candidate.id,
              organizationId: candidate.organizationId,
              resumeCount,
            },
          );
        }
        continue;
      }

      stranded.push({
        turboRunId: candidate.id,
        organizationId: candidate.organizationId,
        resumeCount,
        userId: candidate.userId,
      });
    }

    if (stranded.length > 0) {
      this.logger.warn(`Found ${stranded.length} stranded runs to resume`, {
        turboRunIds: stranded.map((turboRun) => turboRun.turboRunId),
      });
    }

    return stranded;
  }

  async expireAutonomousReviews(
    limit = TURBO_RUN_RECONCILE_SWEEP_LIMIT,
  ): Promise<Array<{ organizationId: string; postId: string }>> {
    // tenant-scope-ignore: platform maintenance scans autonomous pending drafts; each mutation is scoped to the candidate organization.
    const candidates = await this.prisma.post.findMany({
      where: {
        isDeleted: false,
        targetExecutionState: TargetExecutionState.DRAFT,
        reviewDecision: null,
        reviewTurboRunId: { not: null },
        OR: [{ agentStrategyId: { not: null } }, { personaId: { not: null } }],
        createdAt: { lte: new Date(Date.now() - 3_600_000) },
      },
      ...(this.reviewSweepCursor
        ? { cursor: { id: this.reviewSweepCursor }, skip: 1 }
        : {}),
      select: { id: true, reviewTurboRunId: true, organizationId: true },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
    // Advance past long review windows so they cannot starve newer drafts with shorter timeouts.
    this.reviewSweepCursor =
      candidates.length === limit ? candidates.at(-1)?.id : undefined;
    const expired: Array<{ organizationId: string; postId: string }> = [];
    const visited = new Set<string>();
    for (const candidate of candidates) {
      if (
        !candidate.reviewTurboRunId ||
        !candidate.organizationId ||
        visited.has(candidate.reviewTurboRunId)
      )
        continue;
      visited.add(candidate.reviewTurboRunId);
      const ids = await this.reviewService.expireAutonomousReviewTurboRun(
        candidate.reviewTurboRunId,
        candidate.organizationId,
      );
      expired.push(
        ...ids.map((postId) => ({
          organizationId: candidate.organizationId as string,
          postId,
        })),
      );
    }
    return expired;
  }

  /**
   * Retry the durable settlement amounts recorded after failed deductions.
   *
   * This maintenance query intentionally crosses organizations. Candidate
   * rows carry their tenant ids, and each collection attempt uses that scope.
   * The stored marker is the retry source; Turbo run items and pricing are never
   * re-read or re-derived here.
   */
  async reconcileSettlementShortfalls(
    limit: number = TURBO_RUN_SETTLEMENT_SHORTFALL_SWEEP_LIMIT,
  ): Promise<void> {
    // tenant-scope-ignore: platform maintenance sweep — it must collect marked shortfalls across every organization, and each retry is scoped by the candidate organizationId
    const candidates = await this.prisma.turboRun.findMany({
      orderBy: { updatedAt: 'asc' },
      select: {
        id: true,
        organizationId: true,
        settlementShortfall: true,
        settlementShortfallSeq: true,
        userId: true,
      },
      take: limit,
      where: {
        isDeleted: false,
        settlementShortfall: { gt: 0 },
      },
    });

    let collectedCount = 0;

    for (const candidate of candidates) {
      if (!candidate.settlementShortfall || !candidate.settlementShortfallSeq) {
        continue;
      }

      try {
        const isCollected = await this.creditsService.retrySettlementShortfall({
          turboRunId: candidate.id,
          organizationId: candidate.organizationId,
          settlementShortfall: candidate.settlementShortfall,
          settlementShortfallSeq: candidate.settlementShortfallSeq,
          userId: candidate.userId,
        });

        if (isCollected) {
          collectedCount += 1;
        }
      } catch (error: unknown) {
        // One unavailable tenant or row must not block later shortfalls.
        this.logger.error(
          `Turbo run ${candidate.id} settlement shortfall reconciliation failed`,
          error,
          {
            turboRunId: candidate.id,
            organizationId: candidate.organizationId,
            settlementShortfall: candidate.settlementShortfall,
          },
        );
      }
    }

    if (candidates.length > 0) {
      this.logger.log(
        'Turbo run settlement shortfall reconciliation completed',
        {
          candidateCount: candidates.length,
          collectedCount,
        },
      );
    }

    // Settle or release output holds whose generation already ended before the
    // generic expiry sweep sees them. A failed generation query must not skip
    // expiry of unrelated reservations.
    try {
      await this.generationBilling.reconcile();
    } catch (error: unknown) {
      this.logger.error('Generation hold reconciliation failed', error);
    }
    // Charge outputs that completed after their hold expired (#5886).
    try {
      await this.generationBilling.reconcileLateCompletions();
    } catch (error: unknown) {
      this.logger.error('Generation late charge reconciliation failed', error);
    }
    // Retry Crun dispatch aborts whose cleanup failed (#5900).
    try {
      await this.generationBilling.reconcileAbortedCrunDispatches();
    } catch (error: unknown) {
      this.logger.error('Crun dispatch abort reconciliation failed', error);
    }
    // The generic expiry skips workflow holds; close the ones whose execution
    // already ended but whose finalization failed (#7970).
    try {
      await this.workflowGenerationBilling.reconcileTerminalExecutions();
    } catch (error: unknown) {
      this.logger.error('Workflow hold reconciliation failed', error);
    }
    await this.reservationService.expireDue();
  }

  /**
   * Give up on a run that keeps dying. Unfinished items are marked FAILED so
   * the run stops looking like work in flight, then credits are settled — the
   * ledger bills only the drafts that actually landed, so the customer is made
   * whole for everything this run never produced.
   */
  private async failExhaustedTurboRun(params: {
    turboRunId: string;
    organizationId: string;
    resumeCount: number;
    userId: string;
  }): Promise<void> {
    const turboRun = await this.prisma.turboRun.findFirst({
      select: {
        turboRunItems: turboRunItemRowsReadArgs(params.organizationId),
        brandId: true,
        config: true,
        items: true,
      },
      where: scopedWhere(params.organizationId, { id: params.turboRunId }),
    });

    if (!turboRun) {
      return;
    }

    const config = (turboRun.config ?? {}) as TurboRunConfig;
    const items = resolveTurboRunItems(turboRun).map((item) =>
      item.status === TurboRunItemStatus.COMPLETED ||
      item.status === TurboRunItemStatus.FAILED
        ? item
        : {
            ...item,
            error: 'Turbo run run was interrupted and could not be resumed',
            status: TurboRunItemStatus.FAILED,
          },
    );

    const completedCount = items.filter(
      (item) => item.status === TurboRunItemStatus.COMPLETED,
    ).length;

    // Name the shape before the cast. An inline literal widens the optional
    // nested config objects, and the spec tsconfig then rejects the direct
    // `as Prisma.InputJsonValue` conversion as non-overlapping.
    const completedConfig: TurboRunConfig = {
      ...config,
      completedAt: new Date().toISOString(),
      completedCount,
      failedCount: items.length - completedCount,
    };

    await writeTurboRunJsonAndItemRows(this.prisma, {
      turboRunId: params.turboRunId,
      brandId: turboRun.brandId,
      extraTurboRunData: {
        config: completedConfig as Prisma.InputJsonValue,
        status: toPrismaTurboRunStatus(TurboRunStatus.FAILED),
      },
      items,
      organizationId: params.organizationId,
    });

    await this.creditsService.settleTurboRunCredits({
      turboRunId: params.turboRunId,
      organizationId: params.organizationId,
      userId: params.userId,
    });

    this.logger.error(
      `Turbo run ${params.turboRunId} failed out after ${params.resumeCount} resume attempts`,
      undefined,
      {
        turboRunId: params.turboRunId,
        organizationId: params.organizationId,
        resumeCount: params.resumeCount,
      },
    );
  }
}
