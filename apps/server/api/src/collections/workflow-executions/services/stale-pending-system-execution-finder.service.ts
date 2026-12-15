import { AGENT_CONVERSATION_WORKFLOW_IDS } from '@api/collections/workflows/services/agent-runtime-workflow-definitions';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type {
  StalePendingSystemExecutionCandidate,
  StalePendingSystemExecutionCursor,
  StalePendingSystemExecutionQueryOptions,
} from '@genfeedai/contracts/interfaces';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import type { Prisma } from '@genfeedai/prisma';
import { WorkflowExecutionStatus as PrismaWorkflowExecutionStatus } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * Finds workflow executions that have sat `PENDING` past a staleness
 * threshold — candidates for `PendingWorkflowExecutionReconcileService` to
 * check for a live BullMQ job and, if none exists, close instead of leaving
 * the caller polling a run that will never move (#5162).
 *
 * Two populations, each with its own method family:
 * - System-workflow executions (`isSystemAction: true`; `agent.turn.execute`
 *   and friends carry a deterministic `system-workflow-${id}` BullMQ jobId):
 *   `findMany`, `findManyAncient`, `findUpperBoundary`,
 *   `findUpperBoundaryAncient`.
 * - User workflow executions (`isSystemAction: false`): the `*User` variants.
 *   A user run's row is created and started inside one runner call
 *   (`WorkflowExecutionRunnerService.prepareExecution` then `startExecution`)
 *   and is never tied to a BullMQ job by execution id, so a user run that is
 *   still `PENDING` minutes later was refused or abandoned before it started.
 *   Runs that legitimately wait (delay, review gate, running graph) are
 *   `RUNNING`, never `PENDING`, so the status filter already excludes them.
 *
 * Split out of `WorkflowExecutionsService` (already ~1000 lines) rather than
 * growing it further; this query has no other relationship to that service's
 * CRUD/lifecycle surface.
 *
 * Both cohorts below page with a `(createdAt, id)` keyset `cursor` instead of
 * `skip`, so a caller can resume a sweep exactly where the previous page (or
 * the previous tick) left off without re-scanning or missing rows as the
 * underlying `PENDING` set shrinks and grows out from under a multi-page
 * traversal. An optional `upperBoundary` additionally caps a multi-tick lap
 * to the finite set of rows that matched when that lap started, via
 * `findUpperBoundary`/`findUpperBoundaryAncient` below (#5319).
 */
@Traced()
@Injectable()
export class StalePendingSystemExecutionFinderService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * `createdAfter` bounds this to a recent window (#5252 review): a row this
   * fresh is worth a loud failure — the caller is very likely still polling
   * for it. Older rows go through `findManyAncient` instead, which closes
   * them without a customer-facing notification.
   */
  async findMany(
    staleBefore: Date,
    createdAfter: Date,
    options: StalePendingSystemExecutionQueryOptions = {},
  ): Promise<StalePendingSystemExecutionCandidate[]> {
    return this.queryPage(
      { gte: createdAfter, lt: staleBefore },
      options,
      true,
    );
  }

  /** `findMany` for user workflow executions (`isSystemAction: false`). */
  async findManyUser(
    staleBefore: Date,
    createdAfter: Date,
    options: StalePendingSystemExecutionQueryOptions = {},
  ): Promise<StalePendingSystemExecutionCandidate[]> {
    return this.queryPage(
      { gte: createdAfter, lt: staleBefore },
      options,
      false,
    );
  }

  /**
   * Rows older than `createdBefore` — the mirror image of `findMany`'s lower
   * bound (#5252 review). A `PENDING` row this old is never a caller still
   * waiting on today's run; it is either a very old #5162-shaped bug or
   * something unrelated. Either way it must not stay `PENDING` forever, but
   * firing a *fresh* failure notification/webhook for something the user
   * stopped watching long ago would be its own bug — the caller closes these
   * silently instead (see `PendingWorkflowExecutionReconcileService`).
   */
  async findManyAncient(
    createdBefore: Date,
    options: StalePendingSystemExecutionQueryOptions = {},
  ): Promise<StalePendingSystemExecutionCandidate[]> {
    return this.queryPage({ lt: createdBefore }, options, true);
  }

  /** `findManyAncient` for user workflow executions (`isSystemAction: false`). */
  async findManyAncientUser(
    createdBefore: Date,
    options: StalePendingSystemExecutionQueryOptions = {},
  ): Promise<StalePendingSystemExecutionCandidate[]> {
    return this.queryPage({ lt: createdBefore }, options, false);
  }

  /**
   * Live (`INTERACTIVE`) agent-conversation turns still `PENDING` past
   * `createdBefore` (#5622). A separate, canonicalId-filtered query rather than
   * a slice of `findMany`: that cohort pages every `PENDING` system run oldest
   * first, so a backlog of unrelated runs (110k of them in the incident this
   * was written for) would push a user's stuck turn far past the page. Rows
   * whose job a deploy drain intentionally removed (`cancelRequestedAt`) are
   * left to the silent-cancel path.
   */
  async findStalledInteractiveAgentTurns(
    createdBefore: Date,
    createdAfter: Date,
    limit: number,
  ): Promise<StalePendingSystemExecutionCandidate[]> {
    // tenant-scope-ignore: this reconcile runs once per platform sweep tick across every organization, mirroring the other global reconcile jobs in apps/server/workers/src/scheduling
    return this.prisma.workflowExecution.findMany({
      select: {
        cancelRequestedAt: true,
        createdAt: true,
        id: true,
        organizationId: true,
      },
      take: limit,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      where: {
        AND: [
          {
            ...this.buildBaseWhere(
              { gte: createdAfter, lt: createdBefore },
              true,
            ),
            cancelRequestedAt: null,
          },
          {
            canonicalId: { in: [...AGENT_CONVERSATION_WORKFLOW_IDS] },
            dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
          },
        ],
      },
    });
  }

  /**
   * The current last row (by `[createdAt, id]` ascending) of the recent
   * cohort — i.e. its upper edge right now. `PendingWorkflowExecutionReconcileService`
   * captures this once when it starts a new lap and passes it back as
   * `upperBoundary` on every page of that lap, so the lap has a finite,
   * fixed end regardless of how many more rows enter the cohort's moving
   * `[createdAfter, staleBefore)` window on later ticks (#5319).
   */
  async findUpperBoundary(
    staleBefore: Date,
    createdAfter: Date,
  ): Promise<StalePendingSystemExecutionCursor | undefined> {
    return this.queryUpperBoundary(
      { gte: createdAfter, lt: staleBefore },
      true,
    );
  }

  /** `findUpperBoundary` for user workflow executions. */
  async findUpperBoundaryUser(
    staleBefore: Date,
    createdAfter: Date,
  ): Promise<StalePendingSystemExecutionCursor | undefined> {
    return this.queryUpperBoundary(
      { gte: createdAfter, lt: staleBefore },
      false,
    );
  }

  /** The ancient cohort's mirror of `findUpperBoundary` (#5319). */
  async findUpperBoundaryAncient(
    createdBefore: Date,
  ): Promise<StalePendingSystemExecutionCursor | undefined> {
    return this.queryUpperBoundary({ lt: createdBefore }, true);
  }

  /** `findUpperBoundaryAncient` for user workflow executions. */
  async findUpperBoundaryAncientUser(
    createdBefore: Date,
  ): Promise<StalePendingSystemExecutionCursor | undefined> {
    return this.queryUpperBoundary({ lt: createdBefore }, false);
  }

  private buildBaseWhere(
    createdAt: Prisma.WorkflowExecutionWhereInput['createdAt'],
    isSystemAction: boolean,
  ): Prisma.WorkflowExecutionWhereInput {
    return {
      createdAt,
      isDeleted: false,
      isSystemAction,
      status: PrismaWorkflowExecutionStatus.PENDING,
    };
  }

  private async queryUpperBoundary(
    createdAt: Prisma.WorkflowExecutionWhereInput['createdAt'],
    isSystemAction: boolean,
  ): Promise<StalePendingSystemExecutionCursor | undefined> {
    // tenant-scope-ignore: this reconcile runs once per platform sweep tick across every organization, mirroring the other global reconcile jobs in apps/server/workers/src/scheduling
    const [last] = await this.prisma.workflowExecution.findMany({
      select: { createdAt: true, id: true },
      take: 1,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      where: this.buildBaseWhere(createdAt, isSystemAction),
    });
    return last;
  }

  /**
   * Shared query shape for both cohorts, ordered `[createdAt asc, id asc]`
   * so `cursor` (see the type doc on `StalePendingSystemExecutionCursor`)
   * resumes exactly past every row already examined on a prior page —
   * including a row that was examined and left `PENDING` because its BullMQ
   * job was still claimable. Without a stable resume point, a cohort with
   * more "still claimable" rows than a single page could starve every
   * candidate past the first page forever (#5319, following up on #5252's
   * review of #5162).
   *
   * `upperBoundary`, when supplied, additionally caps the scan to rows at or
   * before that snapshot tuple — see the type doc for why a lap needs this
   * on top of `cursor` alone.
   */
  private async queryPage(
    createdAt: Prisma.WorkflowExecutionWhereInput['createdAt'],
    {
      limit = 200,
      cursor,
      upperBoundary,
    }: StalePendingSystemExecutionQueryOptions,
    isSystemAction: boolean,
  ): Promise<StalePendingSystemExecutionCandidate[]> {
    const conditions: Prisma.WorkflowExecutionWhereInput[] = [
      this.buildBaseWhere(createdAt, isSystemAction),
    ];
    if (cursor) {
      conditions.push({
        OR: [
          { createdAt: { gt: cursor.createdAt } },
          {
            AND: [{ createdAt: cursor.createdAt }, { id: { gt: cursor.id } }],
          },
        ],
      });
    }
    if (upperBoundary) {
      conditions.push({
        OR: [
          { createdAt: { lt: upperBoundary.createdAt } },
          {
            AND: [
              { createdAt: upperBoundary.createdAt },
              { id: { lte: upperBoundary.id } },
            ],
          },
        ],
      });
    }

    // tenant-scope-ignore: this reconcile runs once per platform sweep tick across every organization, mirroring the other global reconcile jobs in apps/server/workers/src/scheduling
    return this.prisma.workflowExecution.findMany({
      select: {
        cancelRequestedAt: true,
        createdAt: true,
        id: true,
        organizationId: true,
      },
      take: limit,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      where: conditions.length === 1 ? conditions[0] : { AND: conditions },
    });
  }
}
