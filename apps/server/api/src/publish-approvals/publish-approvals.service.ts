import { randomUUID } from 'node:crypto';
import { isYoutubePlatform } from '@api/action-origin/youtube-app-only.policy';
import { AgentArtifactReferenceService } from '@api/agent-artifacts/agent-artifact-reference.service';
import {
  buildApprovalProvenance,
  isConfirmedInConversation,
  isCurrentMemberApproval,
  isInteractiveApprovalOrigin,
  isPolicyBoundApprovalOrigin,
  isProvenanceMemberApproval,
  readApprovalOrigin,
  readProvenanceConfirmed,
  readProvenanceOrigin,
} from '@api/publish-approvals/publish-approval-action-origin';
import { assertApproverIsNotAuthor } from '@api/publish-approvals/publish-approval-author-check';
import { assertActorPublishesBrand } from '@api/publish-approvals/publish-approval-brand-access';
import {
  type ApprovalPost,
  PublishApprovalContractCodec,
  type PublishApprovalRow,
} from '@api/publish-approvals/publish-approval-contract.codec';
import type { IPublishApprovalHold } from '@api/publish-approvals/publish-approval-hold';
import { digestPublishApprovalValue } from '@api/publish-approvals/publish-approval-integrity';
import { invalidateObservedApproval } from '@api/publish-approvals/publish-approval-invalidation.util';
import {
  PUBLISH_EXECUTION_LEASE_MS,
  resetExpiredPublishExecution,
} from '@api/publish-approvals/publish-approval-lease.util';
import {
  findApprovalPostOrThrow,
  findPublishApprovalOrThrow,
} from '@api/publish-approvals/publish-approval-lookup';
import {
  type ApprovalMediaGateOutcome,
  assertApprovalEnhancementReady,
  assertApprovalMediaReady,
  withMediaWarningProvenance,
  withMediaWarnings,
} from '@api/publish-approvals/publish-approval-media-gate';
import { prepareApprovalMedia } from '@api/publish-approvals/publish-approval-media-preparer';
import {
  ACTIVE_APPROVAL_STATUSES,
  reuseApproval,
} from '@api/publish-approvals/publish-approval-reuse';
import { logApprovalTelemetry } from '@api/publish-approvals/publish-approval-telemetry';
import {
  describeLostPublishClaim,
  describeLostTransition,
  describeRejectedTransition,
} from '@api/publish-approvals/publish-claim-held.util';
import {
  assertYoutubeMemberApproval,
  assertYoutubeUploadStillApproved,
} from '@api/publish-approvals/youtube-member-approval';
import type { ServerLogger, ServerPrisma } from '@api/server.dependencies';
import type { IPublishApprovalMediaPreparer } from '@api/services/channel-video/channel-video.types';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  PersistedReviewDecision,
  PublishApprovalPolicyId,
  PublishApprovalStatus,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import { canTransitionPublishApprovalStatus } from '@genfeedai/contracts/api-types/contracts';
import type {
  ClaimPublishExecutionParams,
  CompletePublishExecutionParams,
  CreateCurrentPostPublishApprovalParams,
  CreatePostPublishApprovalParams,
  IMediaReadinessGate,
  IPublishApproval,
  IPublishScheduleIntent,
  PublishExecutionClaim,
} from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { ConflictException, ForbiddenException } from '@nestjs/common';

export type {
  ClaimPublishExecutionParams,
  CompletePublishExecutionParams,
  CreateCurrentPostPublishApprovalParams,
  CreatePostPublishApprovalParams,
  PublishExecutionClaim,
} from '@genfeedai/contracts/interfaces';

type PublishApprovalTransaction = Pick<
  Prisma.TransactionClient,
  'post' | 'publishApproval'
>;

export class PublishApprovalsService {
  private readonly contractCodec = new PublishApprovalContractCodec();

  constructor(
    private readonly prisma: Pick<
      ServerPrisma,
      | '$transaction'
      | 'credential'
      | 'member'
      | 'organization'
      | 'post'
      | 'publishApproval'
    >,
    private readonly artifactReferenceService: AgentArtifactReferenceService,
    private readonly logger?: ServerLogger,
    private readonly mediaReadinessGate?: IMediaReadinessGate,
    /** Holds back posts whose brand receipt is not cleared (#5786). */
    private readonly publishHold?: IPublishApprovalHold,
    private readonly mediaPreparer?: IPublishApprovalMediaPreparer,
  ) {}

  /** Refuses the post's author approving it when someone else could (#8602). */
  assertApproverIsNotAuthor(params: {
    actorUserId: string;
    body: unknown;
    organizationId: string;
  }): Promise<void> {
    return assertApproverIsNotAuthor(this.prisma, this.contractCodec, params);
  }

  toPublicInterface(row: unknown): IPublishApproval {
    return this.contractCodec.toInterface(row as PublishApprovalRow);
  }

  @Traced()
  async assertPostMutable(
    organizationId: string,
    postId: string,
    transaction?: Prisma.TransactionClient,
  ): Promise<void> {
    const executing = (await (
      transaction ?? this.prisma
    ).publishApproval.findFirst({
      where: {
        organizationId,
        postId,
        status: PublishApprovalStatus.EXECUTING,
      },
    })) as PublishApprovalRow | null;
    if (executing) {
      if (
        executing.updatedAt.getTime() + PUBLISH_EXECUTION_LEASE_MS <=
        Date.now()
      ) {
        await this.resetExpiredExecution(executing, transaction);
        return;
      }
      throw new ConflictException(
        'Cannot edit approved publish scope while provider execution is in flight.',
      );
    }
  }

  @Traced()
  async createForCurrentPost(
    params: CreateCurrentPostPublishApprovalParams<Prisma.TransactionClient>,
  ): Promise<IPublishApproval> {
    const post = await this.getPostOrThrow(
      params.organizationId,
      params.postId,
      params.transaction,
    );
    const scheduleIntent: IPublishScheduleIntent =
      params.mode === 'scheduled'
        ? {
            kind: 'scheduled',
            scheduledAt: this.contractCodec
              .requireScheduledDate(post)
              .toISOString(),
            timezone: post.timezone,
          }
        : { kind: 'immediate' };
    return this.createForPost({
      actorUserId: params.actorUserId,
      body: {
        ...(params.contextVersion !== undefined
          ? { contextVersion: params.contextVersion }
          : {}),
        policy: {
          id: PublishApprovalPolicyId.VERSION_BOUND_V1,
          version: 1,
        },
        postId: params.postId,
        scheduleIntent,
      },
      organizationId: params.organizationId,
      provenance: params.provenance,
      transaction: params.transaction,
    });
  }

  @Traced()
  async createForPost(
    params: CreatePostPublishApprovalParams<Prisma.TransactionClient>,
  ): Promise<IPublishApproval> {
    const client = params.transaction ?? this.prisma;
    const input = this.contractCodec.parseCreateInput(params.body);
    let post = await this.getPostOrThrow(
      params.organizationId,
      input.postId,
      client,
    );
    await this.assertCreatable(post, params.transaction);
    await assertActorPublishesBrand(client as Prisma.TransactionClient, {
      actorUserId: params.actorUserId,
      brandId: post.brandId,
      organizationId: post.organizationId,
    });
    if (
      input.contextVersion !== undefined &&
      input.contextVersion !== post.agentContextVersion
    ) {
      throw new ConflictException('Publish approval context version is stale.');
    }
    this.contractCodec.assertScheduleIntent(post, input.scheduleIntent);
    const destinations = this.contractCodec.canonicalDestinations(post);
    post = await prepareApprovalMedia({
      client,
      destinations,
      post,
      preparer: this.mediaPreparer,
      request: params,
    });

    const versionPin =
      await this.artifactReferenceService.createOrReuseVersionPin({
        createdByUserId: params.actorUserId,
        reference: {
          brandId: post.brandId,
          kind: 'post',
          organizationId: post.organizationId,
          recordId: post.id,
          serializer: 'post',
        },
        transaction: params.transaction,
      });

    const mediaWarnings = await assertApprovalMediaReady({
      destinations,
      gate: this.mediaReadinessGate,
      logger: this.logger,
      post,
    });
    const scope = {
      actorUserId: params.actorUserId,
      artifactVersionPinId: versionPin.id,
      brandId: post.brandId,
      contextVersion: input.contextVersion ?? post.agentContextVersion,
      destinations,
      organizationId: post.organizationId,
      policy: input.policy,
      postId: post.id,
      scheduleIntent: input.scheduleIntent,
    };
    const scopeDigest = digestPublishApprovalValue(scope);
    const findApprovalForScope = () =>
      client.publishApproval.findFirst({
        where: {
          organizationId: post.organizationId,
          postId: post.id,
          scopeDigest,
        },
      });

    const existing =
      (await findApprovalForScope()) as PublishApprovalRow | null;
    if (existing) {
      const reused = await this.reuse(post, existing, params, mediaWarnings);
      // The stored approval carries the warnings from when its scope was first
      // approved. This attempt re-evaluated the same assets, so return the
      // current diagnostics rather than a stale snapshot of them.
      return withMediaWarnings(
        this.contractCodec.toInterface(reused),
        mediaWarnings,
      );
    }

    const id = randomUUID();
    const operationId = digestPublishApprovalValue({
      action: 'publish',
      approvalId: id,
      artifactVersionPinId: versionPin.id,
      destinations,
    });
    const now = new Date();
    const initialTransition = this.contractCodec.transition(
      null,
      PublishApprovalStatus.APPROVED,
      params.actorUserId,
    );

    let approval: PublishApprovalRow;
    try {
      const persistApproval = async (
        tx: PublishApprovalTransaction,
      ): Promise<PublishApprovalRow> => {
        const active = (await tx.publishApproval.findMany({
          where: {
            organizationId: post.organizationId,
            postId: post.id,
            status: { in: [...ACTIVE_APPROVAL_STATUSES] },
          },
        })) as PublishApprovalRow[];
        if (
          active.some(
            (prior) =>
              this.contractCodec.parseStatus(prior.status) ===
              PublishApprovalStatus.EXECUTING,
          )
        ) {
          throw new ConflictException(
            'Cannot replace a publish approval while provider execution is in flight.',
          );
        }
        for (const prior of active) {
          await invalidateObservedApproval(tx, this.contractCodec, prior, {
            invalidatedAt: now,
            invalidationReason: 'A different publish scope was approved.',
            status: PublishApprovalStatus.INVALIDATED,
            statusTransitions: this.contractCodec.toJson([
              ...this.contractCodec.readTransitions(prior.statusTransitions),
              this.contractCodec.transition(
                this.contractCodec.parseStatus(prior.status),
                PublishApprovalStatus.INVALIDATED,
                params.actorUserId,
                'A different publish scope was approved.',
              ),
            ]),
          });
        }

        const created = (await tx.publishApproval.create({
          data: {
            actorUserId: params.actorUserId,
            artifactVersionPinId: versionPin.id,
            brandId: post.brandId,
            contextVersion: scope.contextVersion ?? null,
            destinations: this.contractCodec.toJson(destinations),
            id,
            operationId,
            organizationId: post.organizationId,
            policy: this.contractCodec.toJson(input.policy),
            postId: post.id,
            provenance: this.contractCodec.toJson(
              buildApprovalProvenance(
                withMediaWarningProvenance(params.provenance, mediaWarnings),
                params.actorUserId,
              ),
            ),
            scheduleIntent: this.contractCodec.toJson(input.scheduleIntent),
            scopeDigest,
            status: PublishApprovalStatus.APPROVED,
            statusTransitions: this.contractCodec.toJson([initialTransition]),
          },
        })) as PublishApprovalRow;

        await tx.post.update({
          data: {
            publishApprovalId: created.id,
            reviewDecision: PersistedReviewDecision.APPROVED,
            reviewVersionPinId: versionPin.id,
            reviewedAt: now,
          },
          where: scopedWhere(post.organizationId, { id: post.id }),
        });
        return created;
      };
      approval = params.transaction
        ? await persistApproval(params.transaction)
        : await this.prisma.$transaction(persistApproval);
    } catch (error: unknown) {
      if (
        params.transaction ||
        (error as { code?: unknown }).code !== 'P2002'
      ) {
        throw error;
      }
      const concurrentWinner =
        (await findApprovalForScope()) as PublishApprovalRow | null;
      if (!concurrentWinner) {
        throw error;
      }
      const reusedWinner = await this.reuse(
        post,
        concurrentWinner,
        params,
        mediaWarnings,
      );
      return this.contractCodec.toInterface(reusedWinner);
    }

    this.recordApprovalTelemetry(
      'approve',
      'success',
      'matched',
      post.organizationId,
    );
    return this.contractCodec.toInterface(approval);
  }

  // Checks target eligibility, brand receipt holds, and brand policy holds for workflows and MCP.
  @Traced()
  private async assertCreatable(
    post: ApprovalPost,
    transaction?: Prisma.TransactionClient,
  ): Promise<void> {
    this.contractCodec.assertTargetStatus(post);
    // YouTube: only a member's own request in the app may approve an upload.
    if (isYoutubePlatform(post.platform)) assertYoutubeMemberApproval('upload');
    const origin = readApprovalOrigin();
    await this.publishHold?.assertPostPublishable({
      isConfirmedInConversation: isConfirmedInConversation(),
      isHumanApproval: isInteractiveApprovalOrigin(origin),
      isMemberApproved: isCurrentMemberApproval(),
      isPolicyBound: isPolicyBoundApprovalOrigin(origin),
      organizationId: post.organizationId,
      postId: post.id,
      transaction,
    });
  }

  /** A claim for a held post only goes through if a member minted the approval. */
  @Traced()
  private async assertClaimNotHeld(
    approval: PublishApprovalRow,
  ): Promise<void> {
    const origin = readProvenanceOrigin(approval.provenance);
    await this.publishHold?.assertPostPublishable({
      isConfirmedInConversation: readProvenanceConfirmed(approval.provenance),
      isHumanApproval: isInteractiveApprovalOrigin(origin),
      isMemberApproved: isProvenanceMemberApproval(approval.provenance),
      isPolicyBound: isPolicyBoundApprovalOrigin(origin),
      organizationId: approval.organizationId,
      postId: approval.postId,
    });
  }

  @Traced()
  async markQueued(
    approvalId: string,
    organizationId: string,
    actorId?: string,
  ): Promise<IPublishApproval> {
    return this.transitionStatus(
      approvalId,
      organizationId,
      PublishApprovalStatus.QUEUED,
      actorId,
    );
  }

  @Traced()
  async markEnqueueFailed(
    approvalId: string,
    organizationId: string,
    reason: string,
  ): Promise<IPublishApproval> {
    return this.transitionStatus(
      approvalId,
      organizationId,
      PublishApprovalStatus.FAILED,
      undefined,
      reason,
    );
  }

  @Traced()
  async claimForExecution(
    params: ClaimPublishExecutionParams,
  ): Promise<PublishExecutionClaim> {
    try {
      let approval = await this.getApprovalOrThrow(
        params.organizationId,
        params.approvalId,
        params.postId,
      );
      if (params.operationId !== approval.operationId) {
        throw new ConflictException(
          'Queued publish operation identity is stale.',
        );
      }
      if (params.versionPinId !== approval.artifactVersionPinId) {
        throw new ConflictException(
          'Queued artifact version identity is stale.',
        );
      }
      const initialStatus = this.contractCodec.parseStatus(approval.status);
      if (initialStatus === PublishApprovalStatus.PUBLISHED) {
        this.recordApprovalTelemetry(
          'execute',
          'success',
          'matched',
          params.organizationId,
        );
        return {
          approval: this.contractCodec.toInterface(approval),
          executionStartedAt: null,
          isAlreadyPublished: true,
        };
      }
      if (initialStatus === PublishApprovalStatus.EXECUTING) {
        approval = await this.resetExpiredExecution(approval);
      }

      const post = await this.getPostOrThrow(
        params.organizationId,
        params.postId,
      );
      try {
        this.contractCodec.assertTargetStatus(post);
      } catch (error: unknown) {
        await this.invalidatePost(
          approval.organizationId,
          approval.postId,
          'The canonical publish target entered an ineligible execution state.',
        );
        throw error;
      }
      await this.assertClaimNotHeld(approval);
      assertYoutubeUploadStillApproved(post.platform, approval.provenance);
      await assertApprovalEnhancementReady({
        gate: this.mediaReadinessGate,
        post,
        provenance: approval.provenance,
      });
      await this.assertCurrentAuthorization(approval);
      await this.assertApprovalScope(approval, post);
      try {
        await this.artifactReferenceService.assertVersionPinCurrent({
          pinId: approval.artifactVersionPinId,
          readContext: {
            brandId: approval.brandId,
            organizationId: approval.organizationId,
          },
        });
      } catch (error: unknown) {
        await this.invalidatePost(
          approval.organizationId,
          approval.postId,
          'The approved immutable artifact version is no longer current.',
        );
        throw error;
      }

      const executionStartedAt = new Date();
      const claimed = await this.prisma.publishApproval.updateMany({
        data: {
          lastError: null,
          status: PublishApprovalStatus.EXECUTING,
          statusTransitions: this.contractCodec.toJson([
            ...this.contractCodec.readTransitions(approval.statusTransitions),
            this.contractCodec.transition(
              this.contractCodec.parseStatus(approval.status),
              PublishApprovalStatus.EXECUTING,
            ),
          ]),
          updatedAt: executionStartedAt,
        },
        where: {
          id: approval.id,
          organizationId: approval.organizationId,
          status: PublishApprovalStatus.QUEUED,
          updatedAt: approval.updatedAt,
        },
      });
      if (claimed.count !== 1) {
        const { status } = await this.getApprovalOrThrow(
          params.organizationId,
          params.approvalId,
          params.postId,
        );
        throw new ConflictException(describeLostPublishClaim(status));
      }

      const updated = await this.getApprovalOrThrow(
        params.organizationId,
        params.approvalId,
        params.postId,
      );
      return {
        approval: this.contractCodec.toInterface(updated),
        executionStartedAt: updated.updatedAt.toISOString(),
        isAlreadyPublished: false,
      };
    } catch (error: unknown) {
      this.recordApprovalTelemetry(
        'execute',
        'failure',
        'blocked',
        params.organizationId,
      );
      throw error;
    }
  }

  @Traced()
  async completeExecution(
    params: CompletePublishExecutionParams,
  ): Promise<IPublishApproval> {
    const approval = await this.completeClaimedExecution(params);
    this.recordApprovalTelemetry(
      'execute',
      params.isSuccessful ? 'success' : 'failure',
      'matched',
      params.organizationId,
    );
    return approval;
  }

  @Traced()
  async invalidatePost(
    organizationId: string,
    postId: string,
    reason: string,
    actorId?: string,
    transaction?: Prisma.TransactionClient,
    deferTelemetry?: (emit: () => void) => void,
  ): Promise<void> {
    const now = new Date();
    const invalidate = async (tx: Prisma.TransactionClient) => {
      // Read within the transaction so an execution claim cannot race invalidation.
      const approvals = (await tx.publishApproval.findMany({
        where: {
          organizationId,
          postId,
          status: { in: [...ACTIVE_APPROVAL_STATUSES] },
        },
      })) as PublishApprovalRow[];
      if (
        approvals.some(
          (approval) =>
            this.contractCodec.parseStatus(approval.status) ===
            PublishApprovalStatus.EXECUTING,
        )
      ) {
        throw new ConflictException(
          'Cannot invalidate a publish approval while provider execution is in flight.',
        );
      }
      for (const approval of approvals) {
        await invalidateObservedApproval(tx, this.contractCodec, approval, {
          invalidatedAt: now,
          invalidationReason: reason,
          status: PublishApprovalStatus.INVALIDATED,
          statusTransitions: this.contractCodec.toJson([
            ...this.contractCodec.readTransitions(approval.statusTransitions),
            this.contractCodec.transition(
              this.contractCodec.parseStatus(approval.status),
              PublishApprovalStatus.INVALIDATED,
              actorId,
              reason,
            ),
          ]),
        });
      }
      // Clear every approval marker, not just the pin id: leaving
      // reviewDecision=APPROVED / reviewVersionPinId set lets the worker's
      // legacy-pin fallback enqueue a job without approval identities, which
      // execution then rejects.
      await tx.post.updateMany({
        data: {
          publishApprovalId: null,
          reviewDecision: null,
          reviewVersionPinId: null,
        },
        where: {
          id: postId,
          isDeleted: false,
          organizationId: organizationId,
        },
      });
    };
    await (transaction
      ? invalidate(transaction)
      : this.prisma.$transaction(invalidate));
    const emit = () =>
      this.recordApprovalTelemetry(
        'revoke',
        'success',
        'not_applicable',
        organizationId,
      );
    if (deferTelemetry) deferTelemetry(emit);
    else emit();
  }

  @Traced()
  private async completeClaimedExecution(
    params: CompletePublishExecutionParams,
  ): Promise<IPublishApproval> {
    const current = await this.getApprovalOrThrow(
      params.organizationId,
      params.approvalId,
    );
    if (current.operationId !== params.operationId) {
      throw new ConflictException(
        'Publish completion operation identity is stale.',
      );
    }
    if (current.artifactVersionPinId !== params.versionPinId) {
      throw new ConflictException(
        'Publish completion artifact version identity is stale.',
      );
    }

    const from = this.contractCodec.parseStatus(current.status);
    const next = params.isSuccessful
      ? PublishApprovalStatus.PUBLISHED
      : PublishApprovalStatus.FAILED;
    if (from === next) {
      return this.contractCodec.toInterface(current);
    }
    if (from !== PublishApprovalStatus.EXECUTING) {
      throw new ConflictException(
        `Publish approval cannot complete from ${from}.`,
      );
    }

    const executionStartedAt = this.contractCodec.parseExecutionStartedAt(
      params.executionStartedAt,
    );
    if (current.updatedAt.getTime() !== executionStartedAt.getTime()) {
      throw new ConflictException(
        'Publish execution lease is stale or has been reclaimed.',
      );
    }
    if (
      executionStartedAt.getTime() + PUBLISH_EXECUTION_LEASE_MS <=
      Date.now()
    ) {
      throw new ConflictException('Publish execution lease has expired.');
    }

    const failureReason = params.isSuccessful
      ? undefined
      : (params.error ?? 'Provider execution failed.');
    const completed = await this.prisma.publishApproval.updateMany({
      data: {
        ...(params.isSuccessful ? { executedAt: new Date() } : {}),
        lastError: failureReason ?? null,
        status: next,
        statusTransitions: this.contractCodec.toJson([
          ...this.contractCodec.readTransitions(current.statusTransitions),
          this.contractCodec.transition(from, next, undefined, failureReason),
        ]),
      },
      where: {
        artifactVersionPinId: params.versionPinId,
        id: current.id,
        operationId: params.operationId,
        organizationId: params.organizationId,
        status: PublishApprovalStatus.EXECUTING,
        updatedAt: executionStartedAt,
      },
    });
    if (completed.count !== 1) {
      throw new ConflictException(
        'Publish execution lease changed before completion.',
      );
    }

    const updated = await this.getApprovalOrThrow(
      params.organizationId,
      params.approvalId,
    );
    return this.contractCodec.toInterface(updated);
  }

  private resetExpiredExecution(
    approval: PublishApprovalRow,
    transaction?: Prisma.TransactionClient,
  ): Promise<PublishApprovalRow> {
    return resetExpiredPublishExecution(
      transaction ?? this.prisma,
      this.contractCodec,
      approval,
    );
  }

  private recordApprovalTelemetry(
    action: 'approve' | 'execute' | 'reject' | 'revoke',
    outcome: 'failure' | 'success',
    integrity: 'blocked' | 'matched' | 'not_applicable',
    organizationId: string,
  ): void {
    logApprovalTelemetry(
      this.logger,
      action,
      outcome,
      integrity,
      organizationId,
    );
  }

  @Traced()
  private async transitionStatus(
    approvalId: string,
    organizationId: string,
    next: PublishApprovalStatus,
    actorId?: string,
    reason?: string,
  ): Promise<IPublishApproval> {
    const current = await this.getApprovalOrThrow(organizationId, approvalId);
    const from = this.contractCodec.parseStatus(current.status);
    if (from === next) return this.contractCodec.toInterface(current);
    if (!canTransitionPublishApprovalStatus(from, next)) {
      throw new ConflictException(describeRejectedTransition(from, next));
    }
    // Guard the write with the prior status to reject concurrent transitions.
    const transitioned = await this.prisma.publishApproval.updateMany({
      data: {
        ...(next === PublishApprovalStatus.PUBLISHED
          ? { executedAt: new Date() }
          : {}),
        ...(reason ? { lastError: reason } : {}),
        status: next,
        statusTransitions: this.contractCodec.toJson([
          ...this.contractCodec.readTransitions(current.statusTransitions),
          this.contractCodec.transition(from, next, actorId, reason),
        ]),
      },
      where: { id: current.id, organizationId: organizationId, status: from },
    });
    if (transitioned.count !== 1) {
      const latest =
        next === PublishApprovalStatus.QUEUED
          ? await this.getApprovalOrThrow(organizationId, approvalId)
          : undefined;
      if (latest?.status === PublishApprovalStatus.QUEUED) {
        return this.contractCodec.toInterface(latest);
      }
      throw new ConflictException(describeLostTransition(from, latest?.status));
    }
    const updated = await this.getApprovalOrThrow(organizationId, approvalId);
    return this.contractCodec.toInterface(updated);
  }

  @Traced()
  private async assertApprovalScope(
    approval: PublishApprovalRow,
    post: ApprovalPost,
  ): Promise<void> {
    const destinations = this.contractCodec.readDestinations(
      approval.destinations,
    );
    const intent = this.contractCodec.readScheduleIntent(
      approval.scheduleIntent,
    );
    const policy = this.contractCodec.readPolicy(approval.policy);
    const expectedScope = {
      actorUserId: approval.actorUserId,
      artifactVersionPinId: approval.artifactVersionPinId,
      brandId: post.brandId,
      contextVersion: approval.contextVersion,
      destinations: this.contractCodec.canonicalDestinations(post),
      organizationId: post.organizationId,
      policy,
      postId: post.id,
      scheduleIntent: intent,
    };
    try {
      this.contractCodec.assertScheduleIntent(post, intent);
    } catch (error: unknown) {
      await this.invalidatePost(
        approval.organizationId,
        approval.postId,
        'The protected publish schedule intent changed.',
      );
      throw error;
    }
    if (
      approval.organizationId !== post.organizationId ||
      approval.brandId !== post.brandId ||
      approval.contextVersion !== post.agentContextVersion ||
      post.publishApprovalId !== approval.id ||
      destinations[0]?.credentialId !== post.credentialId ||
      approval.scopeDigest !== digestPublishApprovalValue(expectedScope)
    ) {
      await this.invalidatePost(
        approval.organizationId,
        approval.postId,
        'Artifact, organization, brand, destination, schedule, actor, context, or policy changed.',
      );
      throw new ConflictException(
        'Publish approval scope no longer matches the canonical Post.',
      );
    }

    // Normalize the destination platform to the Prisma enum before lookup.
    const approvedPlatform =
      destinations[0]?.platform != null
        ? String(destinations[0].platform)
        : undefined;
    const credentialPlatform = toPrismaCredentialPlatform(approvedPlatform);

    // Reject unknown platforms so the lookup cannot authorize another credential.
    if (approvedPlatform && !credentialPlatform) {
      await this.invalidatePost(
        approval.organizationId,
        approval.postId,
        'The approved destination platform is not a recognized credential platform.',
      );
      throw new ForbiddenException(
        'Approved publish destination is no longer authorized.',
      );
    }

    const credential = await this.prisma.credential.findFirst({
      select: { id: true },
      where: scopedWhere(post.organizationId, {
        brandId: post.brandId,
        id: post.credentialId,
        isConnected: true,
        ...(credentialPlatform ? { platform: credentialPlatform } : {}),
      }),
    });
    if (!credential) {
      await this.invalidatePost(
        approval.organizationId,
        approval.postId,
        'The approved destination credential is no longer authorized.',
      );
      throw new ForbiddenException(
        'Approved publish destination is no longer authorized.',
      );
    }
  }

  @Traced()
  private async assertCurrentAuthorization(
    approval: PublishApprovalRow,
  ): Promise<void> {
    const [member, organization] = await Promise.all([
      this.prisma.member.findFirst({
        select: { id: true },
        where: scopedWhere(approval.organizationId, {
          isActive: true,
          userId: approval.actorUserId,
        }),
      }),
      this.prisma.organization.findFirst({
        select: { userId: true },
        where: { id: approval.organizationId, isDeleted: false },
      }),
    ]);
    if (!member && organization?.userId !== approval.actorUserId) {
      await this.invalidatePost(
        approval.organizationId,
        approval.postId,
        'The approving actor is no longer authorized for the organization.',
      );
      throw new ForbiddenException(
        'Publish approver is no longer authorized for the organization.',
      );
    }
    try {
      await assertActorPublishesBrand(
        this.prisma as unknown as Prisma.TransactionClient,
        {
          actorUserId: approval.actorUserId,
          brandId: approval.brandId,
          organizationId: approval.organizationId,
        },
      );
    } catch (error: unknown) {
      if (error instanceof ForbiddenException) {
        await this.invalidatePost(
          approval.organizationId,
          approval.postId,
          'The approving actor is no longer assigned to this brand.',
        );
      }
      throw error;
    }
  }

  /** Who approved the latest publish of a post: whose schedule a repeat of it is. */
  @Traced()
  async readApproverId(
    organizationId: string,
    postId: string,
    transaction?: Prisma.TransactionClient,
  ): Promise<string | undefined> {
    const approval = await (
      transaction ?? this.prisma
    ).publishApproval.findFirst({
      orderBy: { createdAt: 'desc' },
      select: { actorUserId: true },
      where: { organizationId, postId },
    });
    return approval?.actorUserId;
  }

  /** Reuses the approval already minted for this scope, and records a stronger confirmation on it. */
  @Traced()
  private async reuse(
    post: ApprovalPost,
    approval: PublishApprovalRow,
    params: CreatePostPublishApprovalParams<Prisma.TransactionClient>,
    mediaWarnings: ApprovalMediaGateOutcome,
  ): Promise<PublishApprovalRow> {
    const reused = await reuseApproval({
      approval,
      client: params.transaction ?? this.prisma,
      codec: this.contractCodec,
      mediaWarnings,
      params,
      post,
    });
    this.recordApprovalTelemetry(
      'approve',
      'success',
      'matched',
      post.organizationId,
    );
    return reused;
  }

  @Traced()
  private async getPostOrThrow(
    organizationId: string,
    postId: string,
    client: Pick<Prisma.TransactionClient, 'post'> = this.prisma,
  ): Promise<ApprovalPost> {
    return findApprovalPostOrThrow(client.post, organizationId, postId);
  }

  private getApprovalOrThrow(
    organizationId: string,
    approvalId: string,
    postId?: string,
    transaction?: Prisma.TransactionClient,
  ): Promise<PublishApprovalRow> {
    return findPublishApprovalOrThrow(
      (transaction ?? this.prisma).publishApproval,
      organizationId,
      approvalId,
      postId,
    );
  }
}
