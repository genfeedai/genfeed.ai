import { currentWorkflowGenerationDispatch } from '@api/collections/workflow-executions/services/workflow-generation-dispatch.context';
import {
  type AttachedContinuationOutput,
  assertProviderCallbackAction,
  assertSameIdentity,
  buildFailedOutput,
  buildFinalOutput,
  buildIdentityWhere,
  buildProviderSubmittedUpdate,
  type ContinuationReconciliationCandidate,
  type ContinuationRow,
  type ContinuationSettlement,
  type ProviderContinuationIdentity,
  planInitialOutputAttach,
  validateActionOutput,
} from '@api/collections/workflows/services/workflow-continuation-output.util';
import { findFalMeasurementConflict } from '@api/helpers/utils/credits/fal-output-duration.util';
import { workflowGenerationOperationId } from '@api/helpers/utils/credits/workflow-generation-evidence.util';
import {
  IngredientStatus,
  WORKFLOW_NODE_CONTINUATION_ACTIVE_STATUSES,
  WORKFLOW_NODE_CONTINUATION_PROVIDER_SETTLED_STATUSES,
  WORKFLOW_NODE_CONTINUATION_SUBMISSION_STATUSES,
} from '@genfeedai/contracts';

export type {
  AttachedContinuationOutput,
  ContinuationReconciliationCandidate,
  ContinuationSettlement,
  ProviderContinuationIdentity,
} from '@api/collections/workflows/services/workflow-continuation-output.util';

import { WorkflowGenerationBillingService } from '@api/collections/credits/services/workflow-generation-billing.service';
import { createWorkflowMediaCostIntent } from '@api/collections/workflows/services/workflow-media-cost-intent';
import {
  finishWorkflowContinuationSettlement,
  recordFundedWorkflowSubmissionIntent,
} from '@api/collections/workflows/services/workflow-node-continuation-billing.util';
import { mergeWorkflowProviderResult } from '@api/collections/workflows/services/workflow-provider-result.util';
import { HeygenPollQueueService } from '@api/queues/heygen-poll/heygen-poll-queue.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { canReceiveProviderWebhooks } from '@genfeedai/config';
import {
  Prisma,
  WorkflowExecutionStatus as PrismaWorkflowExecutionStatus,
  WorkflowNodeContinuationStatus,
} from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;

const RESUME_LEASE_MS = 5 * 60 * 1000;

/**
 * A provider callback can land between a writer's read and its write. Each
 * writer compares the status and `updatedAt` it read, and re-reads when the row
 * moved (#9734).
 */
const CAS_WRITE_ATTEMPTS = 3;

@Traced()
@Injectable()
export class WorkflowNodeContinuationService {
  private readonly logContext = 'WorkflowNodeContinuationService';

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly configService?: ConfigService,
    private readonly heygenPollQueueService?: HeygenPollQueueService,
    @Optional()
    private readonly generationBilling?: WorkflowGenerationBillingService,
  ) {}

  async createBeforeProviderSubmission(input: {
    model?: string;
    actionId: string;
    executionId: string;
    ingredientId: string;
    isByok?: boolean;
    nodeId: string;
    organizationId: string;
    provider: string;
    workflowVersionId: string;
  }): Promise<{ continuationId: string }> {
    assertProviderCallbackAction(input.actionId);

    const row = await this.prisma.$transaction(async (transaction) => {
      const execution = await transaction.workflowExecution.findFirst({
        select: { generationBilling: true, id: true },
        where: {
          id: input.executionId,
          isDeleted: false,
          organizationId: input.organizationId,
          workflowVersionId: input.workflowVersionId,
        },
      });
      if (!execution) {
        throw new Error(
          `Workflow continuation execution ${input.executionId} does not match organization/version`,
        );
      }

      const ingredient = await transaction.ingredient.findFirst({
        select: { id: true },
        where: {
          id: input.ingredientId,
          isDeleted: false,
          organizationId: input.organizationId,
        },
      });
      if (!ingredient) {
        throw new Error(
          `Workflow continuation ingredient ${input.ingredientId} is outside organization ${input.organizationId}`,
        );
      }

      const existing = (await transaction.workflowNodeContinuation.findUnique({
        where: {
          executionId_nodeId: {
            executionId: input.executionId,
            nodeId: input.nodeId,
          },
          organizationId: input.organizationId,
        },
      })) as ContinuationRow | null;
      if (existing) {
        assertSameIdentity(existing, input);
        throw new Error(
          `Workflow continuation ${existing.id} already owns an ambiguous provider submission; automatic resubmission is forbidden`,
        );
      }

      const continuation = (await transaction.workflowNodeContinuation.create({
        data: {
          actionId: input.actionId,
          executionId: input.executionId,
          ingredientId: input.ingredientId,
          isByok: input.isByok ?? false,
          nodeId: input.nodeId,
          organizationId: input.organizationId,
          provider: input.provider,
          status: WorkflowNodeContinuationStatus.PENDING_SUBMISSION,
          workflowVersionId: input.workflowVersionId,
        },
      })) as ContinuationRow;
      await createWorkflowMediaCostIntent(transaction, input, continuation.id);
      if (execution.generationBilling) {
        await recordFundedWorkflowSubmissionIntent(
          this.generationBilling,
          transaction,
          input.executionId,
          input.organizationId,
        );
      }
      return continuation;
    });

    return { continuationId: row.id };
  }

  async markProviderSubmitted(input: {
    continuationId: string;
    externalId: string;
    organizationId: string;
    completionQuantities?: {
      width?: number;
      height?: number;
      duration?: number;
    };
  }): Promise<void> {
    const webhookUrl = this.configService?.get('GENFEEDAI_WEBHOOKS_URL');
    const requiresPoll = !canReceiveProviderWebhooks(webhookUrl);
    await this.prisma.$transaction(async (transaction) => {
      for (let attempt = 1; attempt <= CAS_WRITE_ATTEMPTS; attempt += 1) {
        const continuation =
          (await transaction.workflowNodeContinuation.findFirst({
            where: {
              id: input.continuationId,
              organizationId: input.organizationId,
            },
          })) as ContinuationRow | null;
        if (!continuation) {
          throw new Error(
            `Workflow continuation ${input.continuationId} not found in organization`,
          );
        }

        // sql-risk-audit: ignore bulk-write-tenant-review -- compare-and-set on continuation.id after the tenant-scoped load of this row.
        const written = await transaction.workflowNodeContinuation.updateMany({
          data: buildProviderSubmittedUpdate(continuation, input, requiresPoll),
          where: {
            id: continuation.id,
            organizationId: input.organizationId,
            status: continuation.status,
            updatedAt: continuation.updatedAt,
          },
        });
        if (written.count !== 1) {
          continue;
        }
        await this.generationBilling?.recordContinuationProof(
          transaction,
          continuation,
          { kind: 'accepted', providerJobId: input.externalId },
        );
        return;
      }
      throw new Error(
        `Workflow continuation ${input.continuationId} changed during every attempt to record its submission`,
      );
    });

    if (requiresPoll) {
      try {
        await this.reconcileHeygenPollTransport(input.continuationId);
      } catch (error: unknown) {
        this.logger.warn(
          `${this.logContext} left HeyGen poll dispatch in the durable outbox`,
          {
            continuationId: input.continuationId,
            error: error instanceof Error ? error.message : String(error),
          },
        );
      }
    }
  }

  /** Only the server's file probe can fill missing quantities after durable provider acceptance. */
  async recordFalOutputMeasurement(input: {
    continuationId: string;
    organizationId: string;
    ingredientId: string;
    externalId: string;
    measurement: {
      width: number;
      height: number;
      duration: number;
      framesPerSecond: number;
      assetHash: string;
      sizeBytes: number;
      assetKey: string;
    };
  }): Promise<void> {
    const measured = input.measurement;
    if (
      ![measured.width, measured.height, measured.sizeBytes].every(
        (value) => Number.isSafeInteger(value) && value > 0,
      ) ||
      ![measured.duration, measured.framesPerSecond].every(
        (value) => Number.isFinite(value) && value > 0,
      ) ||
      !SHA256_HEX_PATTERN.test(measured.assetHash) ||
      !measured.assetKey
    )
      throw new Error('Fal output measurement is incomplete');
    await this.prisma.$transaction(async (transaction) => {
      const row = await transaction.workflowNodeContinuation.findFirst({
        where: {
          id: input.continuationId,
          organizationId: input.organizationId,
          ingredientId: input.ingredientId,
          externalId: input.externalId,
          provider: 'fal',
          status: WorkflowNodeContinuationStatus.WAITING_PROVIDER,
        },
        select: {
          id: true,
          providerResult: true,
          status: true,
          updatedAt: true,
        },
      });
      if (!row)
        throw new Error(
          'Fal output measurement has no matching accepted continuation',
        );
      const original = this.readProviderResult(row.providerResult);
      const accepted = this.readProviderResult(original.acceptedFalOutput);
      if (accepted.externalId !== input.externalId)
        throw new Error('Fal accepted output identity changed');
      const reported = this.readProviderResult(accepted.completionQuantities);
      const conflict = findFalMeasurementConflict(reported, measured);
      if (conflict)
        throw new Error(`Fal measured ${conflict} disagrees with the provider`);
      const existing = this.readProviderResult(original.measuredFalOutput);
      if (
        original.measuredFalOutput !== undefined &&
        (existing.externalId !== input.externalId ||
          Object.entries(measured).some(
            ([key, value]) =>
              this.readProviderResult(existing.measurement)[key] !== value,
          ))
      )
        throw new Error('Fal output measurement changed');
      const updated = await transaction.workflowNodeContinuation.updateMany({
        where: {
          id: row.id,
          organizationId: input.organizationId,
          status: row.status,
          updatedAt: row.updatedAt,
          externalId: input.externalId,
        },
        data: {
          providerResult: {
            ...original,
            measuredFalOutput: {
              externalId: input.externalId,
              measurement: measured,
            },
          } as Prisma.InputJsonValue,
        },
      });
      if (updated.count !== 1)
        throw new Error('Fal output measurement lost its continuation claim');
    });
  }

  private readProviderResult(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  async requestHeygenPollAttempt(input: {
    attempt: number;
    continuationId: string;
    externalId: string;
    organizationId: string;
  }): Promise<void> {
    const updated = await this.prisma.workflowNodeContinuation.updateMany({
      data: {
        pollAttempt: input.attempt,
        pollDispatchClaimedAt: null,
        pollDispatchedAt: null,
      },
      where: {
        externalId: input.externalId,
        id: input.continuationId,
        organizationId: input.organizationId,
        provider: 'heygen',
        status: WorkflowNodeContinuationStatus.WAITING_PROVIDER,
      },
    });
    if (updated.count !== 1) {
      throw new Error(
        `HeyGen continuation ${input.continuationId} cannot schedule poll attempt ${input.attempt}`,
      );
    }
    await this.reconcileHeygenPollTransport(input.continuationId);
  }

  async reconcileHeygenPollTransport(continuationId?: string): Promise<number> {
    if (!this.heygenPollQueueService) {
      return 0;
    }
    // tenant-scope-ignore: cross-organization poller sweep; every write after it is scoped with the row organizationId
    const rows = (await this.prisma.workflowNodeContinuation.findMany({
      take: 100,
      where: {
        ...(continuationId ? { id: continuationId } : {}),
        externalId: { not: null },
        pollAttempt: { not: null },
        provider: 'heygen',
        status: WorkflowNodeContinuationStatus.WAITING_PROVIDER,
      },
    })) as ContinuationRow[];
    let dispatched = 0;
    const staleClaimBefore = new Date(Date.now() - 2 * 60 * 1000);

    for (const row of rows) {
      if (!row.externalId || row.pollAttempt === null) {
        continue;
      }
      if (
        row.pollDispatchedAt &&
        (await this.heygenPollQueueService.hasAttempt(row.id, row.pollAttempt))
      ) {
        continue;
      }
      if (
        row.pollDispatchClaimedAt &&
        row.pollDispatchClaimedAt > staleClaimBefore
      ) {
        continue;
      }

      // sql-risk-audit: ignore bulk-write-tenant-review -- compare-and-set on a row already loaded with organizationId; id+pollAttempt is the lease key.
      const claimed = await this.prisma.workflowNodeContinuation.updateMany({
        data: { pollDispatchClaimedAt: new Date() },
        where: {
          id: row.id,
          organizationId: row.organizationId,
          pollAttempt: row.pollAttempt,
          status: WorkflowNodeContinuationStatus.WAITING_PROVIDER,
          OR: [
            { pollDispatchClaimedAt: null },
            { pollDispatchClaimedAt: { lt: staleClaimBefore } },
          ],
        },
      });
      if (claimed.count !== 1) {
        continue;
      }

      try {
        const jobId = await this.heygenPollQueueService.schedule({
          attempt: row.pollAttempt,
          continuationId: row.id,
          externalId: row.externalId,
          ingredientId: row.ingredientId,
          organizationId: row.organizationId,
        });
        if (!jobId) {
          throw new Error('HeyGen poll queue is unavailable');
        }
        // sql-risk-audit: ignore bulk-write-tenant-review -- compare-and-set on the same continuation row already tenant-loaded above.
        await this.prisma.workflowNodeContinuation.updateMany({
          data: {
            pollDispatchClaimedAt: null,
            pollDispatchedAt: new Date(),
          },
          where: {
            id: row.id,
            organizationId: row.organizationId,
            pollAttempt: row.pollAttempt,
            status: WorkflowNodeContinuationStatus.WAITING_PROVIDER,
          },
        });
        dispatched += 1;
      } catch (error: unknown) {
        // sql-risk-audit: ignore bulk-write-tenant-review -- compare-and-set on the same continuation row already tenant-loaded above.
        await this.prisma.workflowNodeContinuation.updateMany({
          data: { pollDispatchClaimedAt: null },
          where: {
            id: row.id,
            organizationId: row.organizationId,
            pollAttempt: row.pollAttempt,
          },
        });
        if (continuationId) {
          throw error;
        }
        this.logger.error(
          `${this.logContext} failed to dispatch HeyGen poll continuation`,
          error,
          {
            continuationId: row.id,
            organizationId: row.organizationId,
            pollAttempt: row.pollAttempt,
          },
        );
      }
    }
    return dispatched;
  }

  async findCallbackTarget(input: {
    continuationId: string;
    provider: string;
  }): Promise<{
    externalId: string | null;
    ingredientId: string;
    organizationId: string;
  } | null> {
    // tenant-scope-ignore: provider callbacks are matched by provider identity before any tenant is known; every write after it is scoped with the row organizationId
    return (await this.prisma.workflowNodeContinuation.findFirst({
      select: { externalId: true, ingredientId: true, organizationId: true },
      where: {
        id: input.continuationId,
        provider: input.provider,
      },
    })) as {
      externalId: string | null;
      ingredientId: string;
      organizationId: string;
    } | null;
  }

  /**
   * Whether any continuation row exists for `(executionId, nodeId)` in any
   * status (`PENDING_SUBMISSION`, `SUBMITTED`, `COMPLETED`, `FAILED`). Used
   * before retrying a failed node: once a continuation row exists, a provider
   * job may already have been accepted and automatic resubmission is unsafe.
   */
  async hasContinuationForNode(input: {
    executionId: string;
    nodeId: string;
    organizationId: string;
  }): Promise<boolean> {
    const row = await this.prisma.workflowNodeContinuation.findFirst({
      select: { id: true },
      where: {
        executionId: input.executionId,
        nodeId: input.nodeId,
        organizationId: input.organizationId,
      },
    });
    return Boolean(row);
  }

  async ownsSuspendedNode(input: {
    actionId: string;
    executionId: string;
    nodeId: string;
    organizationId: string;
    workflowVersionId: string;
  }): Promise<boolean> {
    const continuation = await this.prisma.workflowNodeContinuation.findFirst({
      select: { id: true },
      where: {
        actionId: input.actionId,
        executionId: input.executionId,
        nodeId: input.nodeId,
        organizationId: input.organizationId,
        status: { in: [...WORKFLOW_NODE_CONTINUATION_ACTIVE_STATUSES] },
        workflowVersionId: input.workflowVersionId,
      },
    });
    return continuation !== null;
  }

  async findIngredientCallbackTarget(input: {
    ingredientId: string;
    organizationId: string;
    provider: string;
  }): Promise<{ externalId: string | null } | null> {
    return this.prisma.workflowNodeContinuation.findFirst({
      select: { externalId: true },
      where: {
        ingredientId: input.ingredientId,
        organizationId: input.organizationId,
        provider: input.provider,
      },
    });
  }

  async failProviderSubmission(input: {
    continuationId: string;
    error: string;
    organizationId: string;
  }): Promise<void> {
    const rejectedExecution = await this.prisma.$transaction(
      async (transaction) => {
        const continuation =
          (await transaction.workflowNodeContinuation.findFirst({
            where: {
              id: input.continuationId,
              organizationId: input.organizationId,
              status: {
                in: [...WORKFLOW_NODE_CONTINUATION_SUBMISSION_STATUSES],
              },
            },
          })) as ContinuationRow | null;
        if (!continuation) {
          throw new Error(
            `Workflow continuation ${input.continuationId} has no active provider submission to fail`,
          );
        }

        const completedAt = new Date();
        const failed = await transaction.workflowNodeContinuation.updateMany({
          data: {
            completedAt,
            error: input.error,
            status: WorkflowNodeContinuationStatus.FAILED,
          },
          where: {
            id: continuation.id,
            organizationId: input.organizationId,
            status: continuation.status,
          },
        });
        if (failed.count !== 1)
          throw new Error('Workflow submission changed before rejection');
        // The active graph runner completes its own lease after dispatch returns.
        // Clearing it here would replace the provider error with a lost lease.
        const dispatch = currentWorkflowGenerationDispatch();
        const graphOwnsClaim =
          dispatch?.executionId === continuation.executionId &&
          dispatch.organizationId === continuation.organizationId &&
          dispatch.operationId ===
            workflowGenerationOperationId(
              continuation.executionId,
              continuation.nodeId,
              continuation.actionId,
            );
        if (!graphOwnsClaim) {
          await transaction.workflowNodeClaim.updateMany({
            data: {
              error: input.error,
              leaseExpiresAt: null,
              leaseOwnerId: null,
              status: 'failed',
            },
            where: {
              executionId: continuation.executionId,
              nodeId: continuation.nodeId,
              organizationId: input.organizationId,
            },
          });
        }
        await Promise.all([
          transaction.ingredient.updateMany({
            data: { status: IngredientStatus.FAILED },
            where: {
              id: continuation.ingredientId,
              isDeleted: false,
              organizationId: input.organizationId,
            },
          }),
          transaction.workflowExecutionNodeResult.updateMany({
            data: {
              completedAt,
              error: input.error,
              progress: 100,
              status: PrismaWorkflowExecutionStatus.FAILED,
            },
            where: {
              executionId: continuation.executionId,
              nodeId: continuation.nodeId,
              organizationId: input.organizationId,
            },
          }),
        ]);
        if (
          continuation.status ===
          WorkflowNodeContinuationStatus.PENDING_SUBMISSION
        ) {
          await this.generationBilling?.recordContinuationProof(
            transaction,
            continuation,
            { kind: 'submission-rejected' },
          );
          return continuation.executionId;
        }
        return null;
      },
    );
    // Another branch can close the run before the rejection proof commits.
    // Settlement leaves open runs and ambiguous provider intents untouched.
    if (rejectedExecution && this.generationBilling) {
      try {
        await this.generationBilling.settleExecution(
          rejectedExecution,
          input.organizationId,
        );
      } catch (error) {
        this.logger.error(
          'Workflow rejection settlement deferred to the terminal sweep',
          error,
          {
            executionId: rejectedExecution,
            organizationId: input.organizationId,
          },
        );
      }
    }
  }

  async attachInitialOutput(input: {
    actionId: string;
    creditsUsed: number;
    executionId: string;
    initialOutput: unknown;
    nodeId: string;
    organizationId: string;
    workflowVersionId: string;
  }): Promise<AttachedContinuationOutput> {
    validateActionOutput(input.actionId, input.initialOutput);

    return this.prisma.$transaction(async (transaction) => {
      for (let attempt = 1; attempt <= CAS_WRITE_ATTEMPTS; attempt += 1) {
        const continuation =
          (await transaction.workflowNodeContinuation.findFirst({
            where: {
              actionId: input.actionId,
              executionId: input.executionId,
              nodeId: input.nodeId,
              organizationId: input.organizationId,
              workflowVersionId: input.workflowVersionId,
            },
          })) as ContinuationRow | null;
        if (!continuation) {
          throw new Error(
            `Provider-callback action ${input.actionId} did not create a durable continuation before submission`,
          );
        }

        const plan = planInitialOutputAttach(continuation, input.initialOutput);
        if (plan.kind === 'settled-elsewhere') {
          return { kind: 'settled-elsewhere' };
        }
        // sql-risk-audit: ignore bulk-write-tenant-review -- compare-and-set on continuation.id after the tenant-scoped load of this row.
        const written = await transaction.workflowNodeContinuation.updateMany({
          data: {
            creditsUsed: input.creditsUsed,
            initialOutput: input.initialOutput as Prisma.InputJsonValue,
            ...(plan.status === WorkflowNodeContinuationStatus.RESUMING
              ? { resumeClaimedAt: new Date() }
              : {}),
            status: plan.status,
          },
          where: {
            id: continuation.id,
            organizationId: input.organizationId,
            status: continuation.status,
            updatedAt: continuation.updatedAt,
          },
        });
        if (written.count === 1) {
          return plan.result;
        }
      }
      throw new Error(
        `Workflow continuation for node ${input.nodeId} changed during every attempt to attach its initial output`,
      );
    });
  }

  async claimProviderSettlement(input: {
    error?: string;
    identity: ProviderContinuationIdentity;
    provider: string;
    providerResult?: Record<string, unknown>;
    succeeded: boolean;
  }): Promise<ContinuationSettlement> {
    return this.prisma.$transaction(async (transaction) => {
      const continuation =
        // tenant-scope-ignore: provider callbacks are matched by provider identity before any tenant is known; every write after it is scoped with the row organizationId
        (await transaction.workflowNodeContinuation.findFirst({
          where: buildIdentityWhere(input.provider, input.identity),
        })) as ContinuationRow | null;
      if (!continuation) {
        this.logger.warn(`${this.logContext} callback has no continuation`, {
          identity: input.identity,
          provider: input.provider,
        });
        return { kind: 'duplicate' };
      }

      if (continuation.provider !== input.provider) {
        throw new Error(
          `Workflow continuation ${continuation.id} provider mismatch`,
        );
      }

      const terminal =
        continuation.status === WorkflowNodeContinuationStatus.COMPLETED ||
        continuation.status === WorkflowNodeContinuationStatus.FAILED;
      const leaseIsFresh =
        continuation.status === WorkflowNodeContinuationStatus.RESUMING &&
        continuation.resumeClaimedAt !== null &&
        Date.now() - continuation.resumeClaimedAt.getTime() < RESUME_LEASE_MS;
      if (terminal || leaseIsFresh) {
        return { kind: 'duplicate' };
      }

      const providerStatus = input.succeeded
        ? WorkflowNodeContinuationStatus.PROVIDER_SUCCEEDED
        : WorkflowNodeContinuationStatus.PROVIDER_FAILED;
      const hasInitialOutput = continuation.initialOutput !== null;
      const canResume = hasInitialOutput || !input.succeeded;
      const finalOutput =
        input.succeeded && hasInitialOutput
          ? buildFinalOutput(continuation.actionId, continuation.initialOutput)
          : !input.succeeded && hasInitialOutput
            ? buildFailedOutput(
                continuation.actionId,
                continuation.initialOutput,
              )
            : undefined;
      if (finalOutput !== undefined) {
        validateActionOutput(continuation.actionId, finalOutput);
      }

      // sql-risk-audit: ignore bulk-write-tenant-review -- compare-and-set on continuation.id after the tenant-scoped load of this row.
      const claimed = await transaction.workflowNodeContinuation.updateMany({
        data: {
          error: input.error ?? null,
          providerResult: mergeWorkflowProviderResult(
            continuation.providerResult,
            input.providerResult,
          ),
          resumeClaimedAt: canResume ? new Date() : null,
          status: canResume
            ? WorkflowNodeContinuationStatus.RESUMING
            : providerStatus,
        },
        where: {
          id: continuation.id,
          organizationId: continuation.organizationId,
          status: continuation.status,
          updatedAt: continuation.updatedAt,
        },
      });
      if (claimed.count !== 1) {
        return { kind: 'duplicate' };
      }
      if (!canResume) {
        return { kind: 'pending-output' };
      }

      return {
        actionId: continuation.actionId,
        continuationId: continuation.id,
        creditsUsed: continuation.creditsUsed,
        ...(input.succeeded
          ? { finalOutput }
          : {
              error: input.error ?? 'Provider generation failed',
              ...(finalOutput === undefined ? {} : { finalOutput }),
            }),
        executionId: continuation.executionId,
        ingredientId: continuation.ingredientId,
        kind: 'claimed',
        nodeId: continuation.nodeId,
        organizationId: continuation.organizationId,
        workflowVersionId: continuation.workflowVersionId,
      };
    });
  }

  async recordProviderSettlement(input: {
    error?: string;
    identity: ProviderContinuationIdentity;
    provider: string;
    providerResult?: Record<string, unknown>;
    succeeded: boolean;
  }): Promise<'duplicate' | 'recorded'> {
    return this.prisma.$transaction(async (transaction) => {
      const continuation =
        // tenant-scope-ignore: provider callbacks are matched by provider identity before any tenant is known; every write after it is scoped with the row organizationId
        (await transaction.workflowNodeContinuation.findFirst({
          where: buildIdentityWhere(input.provider, input.identity),
        })) as ContinuationRow | null;
      if (!continuation) {
        return 'duplicate';
      }
      if (continuation.provider !== input.provider) {
        throw new Error(
          `Workflow continuation ${continuation.id} provider mismatch`,
        );
      }
      if (
        continuation.status === WorkflowNodeContinuationStatus.COMPLETED ||
        continuation.status === WorkflowNodeContinuationStatus.FAILED ||
        continuation.status === WorkflowNodeContinuationStatus.RESUMING ||
        continuation.status ===
          WorkflowNodeContinuationStatus.PROVIDER_SUCCEEDED ||
        continuation.status === WorkflowNodeContinuationStatus.PROVIDER_FAILED
      ) {
        return 'duplicate';
      }
      const callbackExternalId =
        typeof input.providerResult?.externalId === 'string'
          ? input.providerResult.externalId
          : undefined;
      if (
        continuation.externalId &&
        callbackExternalId &&
        continuation.externalId !== callbackExternalId
      ) {
        throw new Error(
          `Workflow continuation ${continuation.id} callback external identity mismatch`,
        );
      }

      // sql-risk-audit: ignore bulk-write-tenant-review -- compare-and-set on continuation.id after the tenant-scoped load of this row.
      const recorded = await transaction.workflowNodeContinuation.updateMany({
        data: {
          error: input.error ?? null,
          ...(callbackExternalId ? { externalId: callbackExternalId } : {}),
          providerResult: mergeWorkflowProviderResult(
            continuation.providerResult,
            input.providerResult,
          ),
          status: input.succeeded
            ? WorkflowNodeContinuationStatus.PROVIDER_SUCCEEDED
            : WorkflowNodeContinuationStatus.PROVIDER_FAILED,
        },
        where: {
          id: continuation.id,
          organizationId: continuation.organizationId,
          status: continuation.status,
          updatedAt: continuation.updatedAt,
        },
      });
      return recorded.count === 1 ? 'recorded' : 'duplicate';
    });
  }

  async findReconciliationCandidates(): Promise<
    ContinuationReconciliationCandidate[]
  > {
    const staleBefore = new Date(Date.now() - RESUME_LEASE_MS);
    // tenant-scope-ignore: cross-organization poller sweep; every write after it is scoped with the row organizationId
    const rows = (await this.prisma.workflowNodeContinuation.findMany({
      take: 100,
      where: {
        OR: [
          {
            status: {
              in: [...WORKFLOW_NODE_CONTINUATION_PROVIDER_SETTLED_STATUSES],
            },
          },
          {
            resumeClaimedAt: { lt: staleBefore },
            status: WorkflowNodeContinuationStatus.RESUMING,
          },
        ],
      },
    })) as ContinuationRow[];

    // An expired submission lease does not establish provider rejection.
    // Recover only authoritative provider results or a resumable result lease.
    return rows
      .filter(
        (row) =>
          row.status !== WorkflowNodeContinuationStatus.PENDING_SUBMISSION,
      )
      .map((row) => {
        const succeeded =
          row.status === WorkflowNodeContinuationStatus.PROVIDER_SUCCEEDED ||
          (row.status === WorkflowNodeContinuationStatus.RESUMING &&
            row.error === null);
        return {
          continuationId: row.id,
          ...(row.error ? { error: row.error } : {}),
          organizationId: row.organizationId,
          provider: row.provider,
          providerResult:
            row.providerResult && typeof row.providerResult === 'object'
              ? (row.providerResult as Record<string, unknown>)
              : undefined,
          succeeded,
        };
      });
  }

  async findReplicatePollCandidates(): Promise<
    Array<{
      continuationId: string;
      externalId: string;
      ingredientId: string;
      isByok: boolean;
      organizationId: string;
    }>
  > {
    // tenant-scope-ignore: cross-organization poller sweep; every write after it is scoped with the row organizationId
    const rows = await this.prisma.workflowNodeContinuation.findMany({
      select: {
        externalId: true,
        id: true,
        ingredientId: true,
        isByok: true,
        organizationId: true,
      },
      take: 100,
      where: {
        externalId: { not: null },
        provider: 'replicate',
        status: WorkflowNodeContinuationStatus.WAITING_PROVIDER,
      },
    });
    return rows.flatMap((row) =>
      row.externalId
        ? [
            {
              continuationId: row.id,
              externalId: row.externalId,
              ingredientId: row.ingredientId,
              isByok: row.isByok,
              organizationId: row.organizationId,
            },
          ]
        : [],
    );
  }

  async markSettlementFinished(input: {
    continuationId: string;
    organizationId: string;
    succeeded: boolean;
  }): Promise<void> {
    await finishWorkflowContinuationSettlement(
      this.prisma,
      this.generationBilling,
      input,
    );
  }
}
