import { randomUUID } from 'node:crypto';
import { retryOnCreditConflict } from '@api/collections/credits/services/credit-transaction-conflict';
import {
  WORKFLOW_NODE_CLAIM_HEARTBEAT_MS,
  WORKFLOW_NODE_CLAIM_LEASE_MS,
} from '@api/collections/workflows/services/workflow-executor.constants';
import { retryTransactionStart } from '@api/collections/workflows/utils/serializable-retry.util';
import type { NodeClaimStatus } from '@api/collections/workflows/utils/workflow-node-idempotency.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export interface WorkflowNodeClaimLease {
  executionId: string;
  leaseOwnerId: string;
  nodeId: string;
  organizationId: string;
}

export interface WorkflowNodeClaimOptions {
  executionId: string;
  isStaleRunningReclaimEnabled?: boolean;
  nodeId: string;
  organizationId: string;
}

export type DurableNodeClaimOutcome =
  | { action: 'claimed'; lease: WorkflowNodeClaimLease }
  | {
      action: 'skip';
      status: NodeClaimStatus;
      output?: unknown;
      error?: string;
    };

type ClaimClient = {
  workflowNodeClaim: PrismaService['workflowNodeClaim'];
};

/** Only transactional writes belong here. A confirmed rollback replays admission with a fresh lease. */
export type DurableNodeClaimedHandler = (
  tx: Prisma.TransactionClient,
  lease: WorkflowNodeClaimLease,
) => Promise<void>;

/**
 * Thrown when a durable node claim's owner-scoped write (renew or complete)
 * discovers this worker no longer owns the lease — another worker reclaimed
 * the stale-running row. Callers use `instanceof` to skip a redundant
 * stale-owner write instead of letting the error escape uncaught (#4307).
 */
export class WorkflowNodeClaimLeaseLostError extends Error {
  public readonly executionId: string;
  public readonly nodeId: string;

  constructor(lease: Pick<WorkflowNodeClaimLease, 'executionId' | 'nodeId'>) {
    super(
      `Workflow node claim lease lost for ${lease.executionId}/${lease.nodeId}`,
    );
    this.name = 'WorkflowNodeClaimLeaseLostError';
    this.executionId = lease.executionId;
    this.nodeId = lease.nodeId;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Durable (executionId, nodeId) claims for workflow side-effect nodes (#2359).
 *
 * Insert-before-dispatch: first writer wins. A skipped insert on the unique
 * pair means another worker or a BullMQ retry already owns the node — load
 * the stored row and re-emit instead of re-executing publish/DM/credits.
 */
@Traced()
@Injectable()
export class WorkflowNodeClaimService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * When the earliest claim a worker still holds in this run expires, or null
   * when none is held. A provider-callback suspension keeps its claim too, but
   * its continuation resumes the run, so it is not counted.
   *
   * @param params.liveAt ignores leases that had expired by then: a pass that
   * started afterwards has already had its chance to reclaim them.
   */
  async findHeldClaimExpiry(params: {
    executionId: string;
    liveAt?: Date;
    organizationId: string;
  }): Promise<Date | null> {
    const { executionId, liveAt, organizationId } = params;
    // sql-risk-audit: ignore unbounded-read -- one run's claims, unique per (executionId, nodeId), so bounded by its graph's node count; a cap could miss the earliest lease.
    const claims = await this.prisma.workflowNodeClaim.findMany({
      select: { leaseExpiresAt: true, nodeId: true, updatedAt: true },
      where: { executionId, organizationId, status: 'running' },
    });
    if (claims.length === 0) return null;
    // sql-risk-audit: ignore unbounded-read -- one run's continuations, bounded by its graph's node count; a cap could count a suspended node as held.
    const continuations = await this.prisma.workflowNodeContinuation.findMany({
      select: { nodeId: true },
      where: { executionId, organizationId },
    });
    const suspended = new Set(continuations.map((row) => row.nodeId));
    const expiries = claims
      .filter((claim) => !suspended.has(claim.nodeId))
      .map(
        (claim) =>
          claim.leaseExpiresAt?.getTime() ??
          claim.updatedAt.getTime() + WORKFLOW_NODE_CLAIM_LEASE_MS,
      )
      .filter((expiry) => !liveAt || expiry > liveAt.getTime());
    return expiries.length > 0 ? new Date(Math.min(...expiries)) : null;
  }

  async tryClaim(
    params: WorkflowNodeClaimOptions,
    onClaimed?: DurableNodeClaimedHandler,
  ): Promise<DurableNodeClaimOutcome> {
    try {
      if (!onClaimed) {
        return await this.tryClaimWithClient(this.prisma, params);
      }
      return await retryOnCreditConflict(() =>
        retryTransactionStart(() =>
          this.prisma.$transaction(async (tx) => {
            const outcome = await this.tryClaimWithClient(tx, params);
            if (outcome.action === 'claimed') {
              await onClaimed(tx, outcome.lease);
            }
            return outcome;
          }),
        ),
      );
    } catch (error: unknown) {
      this.logger.error('Workflow node claim failed', error, {
        executionId: params.executionId,
        nodeId: params.nodeId,
        organizationId: params.organizationId,
      });
      throw error;
    }
  }

  private async tryClaimWithClient(
    client: ClaimClient,
    params: WorkflowNodeClaimOptions,
  ): Promise<DurableNodeClaimOutcome> {
    const lease = this.createLease(params);
    const leaseExpiresAt = this.getLeaseExpiration();
    // A unique violation aborts PostgreSQL admission transactions before the
    // stored result can be read. Let the database skip an existing claim.
    const inserted = await client.workflowNodeClaim.createMany({
      data: {
        executionId: params.executionId,
        leaseExpiresAt,
        leaseOwnerId: lease.leaseOwnerId,
        nodeId: params.nodeId,
        organizationId: params.organizationId,
        status: 'running',
      },
      skipDuplicates: true,
    });
    if (inserted.count === 1) return { action: 'claimed', lease };

    let existing = await client.workflowNodeClaim.findFirst({
      where: {
        executionId: params.executionId,
        nodeId: params.nodeId,
        organizationId: params.organizationId,
      },
    });
    if (!existing) {
      this.logger.warn(
        'Workflow node claim unique conflict but row missing',
        params,
      );
      throw new Error(
        `Workflow node claim ${params.executionId}/${params.nodeId} disappeared after a unique conflict`,
      );
    }
    // Older rows have no explicit lease expiry, so `updatedAt` remains the
    // compatibility fallback until every in-flight legacy claim settles.
    const now = new Date();
    const staleBefore = new Date(Date.now() - WORKFLOW_NODE_CLAIM_LEASE_MS);
    const isFailed = existing.status === 'failed';
    const isStaleRunning =
      params.isStaleRunningReclaimEnabled !== false &&
      existing.status === 'running' &&
      (existing.leaseExpiresAt
        ? existing.leaseExpiresAt <= now
        : existing.updatedAt < staleBefore);
    if (isFailed || isStaleRunning) {
      // tenant-scope-ignore: organizationId is a literal key of this where; the conditional spread only narrows the lease state
      const reclaimed = await client.workflowNodeClaim.updateMany({
        data: {
          error: null,
          leaseExpiresAt,
          leaseOwnerId: lease.leaseOwnerId,
          output: Prisma.DbNull,
          status: 'running',
        },
        where: {
          executionId: params.executionId,
          nodeId: params.nodeId,
          organizationId: params.organizationId,
          status: isFailed ? 'failed' : 'running',
          ...(isStaleRunning
            ? existing.leaseExpiresAt
              ? { leaseExpiresAt: { lte: now } }
              : {
                  leaseExpiresAt: null,
                  updatedAt: { lt: staleBefore },
                }
            : {}),
        },
      });
      if (reclaimed.count === 1) {
        return { action: 'claimed', lease };
      }
      existing = await client.workflowNodeClaim.findFirst({
        where: {
          executionId: params.executionId,
          nodeId: params.nodeId,
          organizationId: params.organizationId,
        },
      });
      if (!existing) {
        throw new Error(
          `Workflow node claim ${params.executionId}/${params.nodeId} disappeared during reclaim`,
        );
      }
    }
    return {
      action: 'skip',
      error: existing.error ?? undefined,
      output: existing.output ?? undefined,
      status:
        existing.status === 'failed'
          ? 'failed'
          : existing.status === 'running'
            ? 'running'
            : 'completed',
    };
  }

  async complete(params: {
    organizationId: string;
    executionId: string;
    nodeId: string;
    status: Exclude<NodeClaimStatus, 'running'>;
    output?: unknown;
    error?: string;
    leaseOwnerId?: string;
  }): Promise<void> {
    // tenant-scope-ignore: organizationId is a literal key of this where; the conditional spread only narrows the lease state
    const completed = await this.prisma.workflowNodeClaim.updateMany({
      data: {
        error: params.error ?? null,
        leaseExpiresAt: null,
        leaseOwnerId: null,
        output:
          params.output === undefined
            ? undefined
            : (params.output as Prisma.InputJsonValue),
        status: params.status,
      },
      where: {
        executionId: params.executionId,
        nodeId: params.nodeId,
        organizationId: params.organizationId,
        ...(params.leaseOwnerId
          ? { leaseOwnerId: params.leaseOwnerId, status: 'running' }
          : {}),
      },
    });
    if (params.leaseOwnerId && completed.count !== 1) {
      throw new WorkflowNodeClaimLeaseLostError(params);
    }
  }

  /**
   * Gives a claim back without an outcome, for a step that stopped to wait: the
   * pass that wakes it claims the node afresh (#14337).
   */
  async release(lease: WorkflowNodeClaimLease): Promise<void> {
    const released = await this.prisma.workflowNodeClaim.deleteMany({
      where: {
        executionId: lease.executionId,
        leaseOwnerId: lease.leaseOwnerId,
        nodeId: lease.nodeId,
        organizationId: lease.organizationId,
        status: 'running',
      },
    });
    if (released.count !== 1) {
      throw new WorkflowNodeClaimLeaseLostError(lease);
    }
  }

  async renewLease(lease: WorkflowNodeClaimLease): Promise<boolean> {
    const renewed = await this.prisma.workflowNodeClaim.updateMany({
      data: { leaseExpiresAt: this.getLeaseExpiration() },
      where: {
        executionId: lease.executionId,
        leaseOwnerId: lease.leaseOwnerId,
        nodeId: lease.nodeId,
        organizationId: lease.organizationId,
        status: 'running',
      },
    });
    return renewed.count === 1;
  }

  /**
   * Runs `operation` while periodically renewing the durable node-claim
   * lease. A single renewal failure is tolerated (transient DB blip) as
   * long as a later renewal succeeds before the lease's own expiry would
   * have elapsed; once that window closes with no successful renewal, the
   * lease is considered lost, `operation`'s `AbortSignal` is aborted, and
   * this rejects with {@link WorkflowNodeClaimLeaseLostError} once
   * `operation` settles (#4307).
   */
  async runWithLeaseHeartbeat<Result>(
    lease: WorkflowNodeClaimLease,
    operation: (signal: AbortSignal) => Promise<Result>,
  ): Promise<Result> {
    let isLeaseLost = false;
    let lastRenewedAt = Date.now();
    let renewal: Promise<void> | undefined;
    const abortController = new AbortController();
    const markLeaseLost = () => {
      if (isLeaseLost) {
        return;
      }
      isLeaseLost = true;
      abortController.abort();
    };
    const heartbeat = setInterval(() => {
      if (renewal || isLeaseLost) {
        return;
      }
      renewal = this.renewLease(lease)
        .then((renewed) => {
          if (renewed) {
            lastRenewedAt = Date.now();
            return;
          }
          // The owner-scoped update matched no row: another worker already
          // reclaimed this node. This is definitive, unlike a transient
          // renewal failure below, so the lease is lost immediately.
          markLeaseLost();
        })
        .catch((error: unknown) => {
          this.logger.warn('Workflow node claim heartbeat failed', {
            ...lease,
            error: error instanceof Error ? error.message : String(error),
          });
          if (Date.now() - lastRenewedAt >= WORKFLOW_NODE_CLAIM_LEASE_MS) {
            markLeaseLost();
          }
        })
        .finally(() => {
          renewal = undefined;
        });
    }, WORKFLOW_NODE_CLAIM_HEARTBEAT_MS);

    try {
      const result = await operation(abortController.signal);
      await renewal;
      if (isLeaseLost) {
        throw new WorkflowNodeClaimLeaseLostError(lease);
      }
      return result;
    } finally {
      clearInterval(heartbeat);
    }
  }

  private createLease(
    params: Pick<
      WorkflowNodeClaimOptions,
      'executionId' | 'nodeId' | 'organizationId'
    >,
  ): WorkflowNodeClaimLease {
    return {
      executionId: params.executionId,
      leaseOwnerId: randomUUID(),
      nodeId: params.nodeId,
      organizationId: params.organizationId,
    };
  }

  private getLeaseExpiration(): Date {
    return new Date(Date.now() + WORKFLOW_NODE_CLAIM_LEASE_MS);
  }
}
