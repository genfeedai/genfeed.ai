import {
  assertPlatformAvailable,
  withoutHiddenYoutube,
} from '@api/action-origin/youtube-app-only.policy';
import type { CreatePostFollowUpDto } from '@api/collections/post-follow-ups/dto/create-post-follow-up.dto';
import type { ManualFollowUpOutcome } from '@api/collections/post-follow-ups/dto/resolve-manual-post-follow-up.dto';
import type { UpdatePostFollowUpDto } from '@api/collections/post-follow-ups/dto/update-post-follow-up.dto';
import { computePostFollowUpFingerprint } from '@api/collections/post-follow-ups/services/post-follow-up.util';
import { XQuoteEntitlementService } from '@api/collections/post-follow-ups/services/x-quote-entitlement.service';
import { orderedPostIngredientLinks } from '@api/collections/posts/services/post-ingredient-links.util';
import { isXPlatform } from '@api/common/subscriptions/x-posting-billing-gate.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { fromPrismaCredentialPlatform } from '@genfeedai/contracts';
import {
  evaluatePostFollowUpSource,
  POST_FOLLOW_UP_OPEN_STATUSES,
  PostFollowUpAction,
  PostFollowUpMissedTimePolicy,
  PostFollowUpStatus,
  resolvePostFollowUpDueAt,
  resolvePostFollowUpSupport,
  validatePostFollowUpPlan,
} from '@genfeedai/contracts/api-types/contracts/post-follow-up.contract';
import type { IPostFollowUp } from '@genfeedai/contracts/interfaces';
import { type Post, type PostFollowUp, toPrismaJson } from '@genfeedai/prisma';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

type SourceForSupport = Pick<
  Post,
  | 'brandId'
  | 'externalId'
  | 'id'
  | 'isDeleted'
  | 'platform'
  | 'publicationDate'
  | 'publishedAt'
  | 'targetExecutionState'
> & { ingredientLinks: Array<{ id: string }> };

function assertBrandAccess(
  allowed: readonly string[] | undefined,
  ...ids: string[]
) {
  if (allowed && ids.some((id) => !allowed.includes(id))) {
    throw new ForbiddenException(
      'Access to both follow-up brands is required.',
    );
  }
}

/**
 * Plans, reviews and cancels follow-ups: a quote, repost, reshare or Story
 * promotion that goes out after a source post is live. Nothing here sends
 * anything. The worker sweep delivers an approved follow-up once its source
 * has published and its time has come.
 */
@Traced()
@Injectable()
export class PostFollowUpsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly xQuoteEntitlement: XQuoteEntitlementService,
  ) {}

  async create(
    organizationId: string,
    userId: string,
    dto: CreatePostFollowUpDto,
    allowed?: readonly string[],
  ): Promise<IPostFollowUp> {
    if (dto.idempotencyKey) {
      const existing = await this.prisma.postFollowUp.findFirst({
        where: scopedWhere(organizationId, {
          idempotencyKey: dto.idempotencyKey,
        }),
      });
      if (existing) {
        assertBrandAccess(
          allowed,
          existing.brandId,
          existing.destinationBrandId,
        );
        return this.toView(existing, await this.loadSource(existing));
      }
    }

    const scheduledAt = dto.scheduledAt ? new Date(dto.scheduledAt) : null;
    const delayMinutes = scheduledAt ? null : (dto.delayMinutes ?? null);
    const missedTimePolicy =
      dto.missedTimePolicy ?? PostFollowUpMissedTimePolicy.HOLD;
    const commentary = (dto.commentary ?? '').trim();
    const planIssue = validatePostFollowUpPlan({
      action: dto.action,
      commentary,
      missedTimePolicy,
      missedTimeWindowMinutes: dto.missedTimeWindowMinutes,
      timing: { delayMinutes, scheduledAt },
    });
    if (planIssue) {
      throw new BadRequestException(planIssue);
    }

    const source = await this.requireSource(organizationId, dto.sourcePostId);
    assertBrandAccess(allowed, source.brandId);
    const sourceState = evaluatePostFollowUpSource(this.sourceFacts(source));
    if (sourceState.kind === 'dead') {
      throw new BadRequestException(sourceState.reason);
    }
    const destinationBrandId = await this.requireDestination(
      organizationId,
      source,
      dto.action,
      dto.destinationCredentialId,
      allowed,
    );

    const row = await this.prisma.postFollowUp.create({
      data: {
        action: dto.action,
        brandId: source.brandId,
        commentary,
        createdByUserId: userId,
        delayMinutes,
        destinationBrandId,
        destinationCredentialId: dto.destinationCredentialId,
        dueAt: scheduledAt,
        idempotencyKey: dto.idempotencyKey ?? null,
        missedTimePolicy,
        missedTimeWindowMinutes:
          missedTimePolicy === PostFollowUpMissedTimePolicy.PUBLISH_LATE
            ? (dto.missedTimeWindowMinutes ?? null)
            : null,
        organizationId,
        scheduledAt,
        sourcePostId: source.id,
        status: PostFollowUpStatus.AWAITING_APPROVAL,
      },
    });
    return this.toView(row, source);
  }

  async list(
    organizationId: string,
    filter: {
      brandId: string;
      sourcePostId?: string;
      status?: PostFollowUpStatus;
    },
    allowed?: readonly string[],
  ): Promise<IPostFollowUp[]> {
    assertBrandAccess(allowed, filter.brandId);
    const rows = await this.prisma.postFollowUp.findMany({
      orderBy: [
        { dueAt: { nulls: 'last', sort: 'asc' } },
        { createdAt: 'asc' },
      ],
      take: 200,
      where: scopedWhere(organizationId, {
        brandId: filter.brandId,
        ...(allowed ? { destinationBrandId: { in: [...allowed] } } : {}),
        ...(filter.sourcePostId ? { sourcePostId: filter.sourcePostId } : {}),
        ...(filter.status ? { status: filter.status } : {}),
      }),
    });
    return this.toViews(organizationId, rows);
  }

  async get(
    organizationId: string,
    id: string,
    allowed?: readonly string[],
  ): Promise<IPostFollowUp> {
    const row = await this.requireRow(organizationId, id, allowed);
    return this.toView(row, await this.loadSource(row));
  }

  /**
   * Changes what will go out. A change that alters what the person reviewed
   * clears the approval and sends the follow-up back to review, so what is
   * approved is always exactly what is stored.
   */
  async update(
    organizationId: string,
    id: string,
    dto: UpdatePostFollowUpDto,
    allowed?: readonly string[],
  ): Promise<IPostFollowUp> {
    const row = await this.requireOpenRow(organizationId, id, allowed);

    const scheduledAt =
      dto.scheduledAt === undefined
        ? row.scheduledAt
        : dto.scheduledAt === null
          ? null
          : new Date(dto.scheduledAt);
    const delayMinutes = scheduledAt
      ? null
      : dto.delayMinutes === undefined
        ? row.delayMinutes
        : dto.delayMinutes;
    const missedTimePolicy =
      (dto.missedTimePolicy as PostFollowUpMissedTimePolicy | undefined) ??
      (row.missedTimePolicy as PostFollowUpMissedTimePolicy);
    const missedTimeWindowMinutes =
      missedTimePolicy === PostFollowUpMissedTimePolicy.PUBLISH_LATE
        ? dto.missedTimeWindowMinutes === undefined
          ? row.missedTimeWindowMinutes
          : dto.missedTimeWindowMinutes
        : null;
    const commentary = (dto.commentary ?? row.commentary).trim();
    const destinationCredentialId =
      dto.destinationCredentialId ?? row.destinationCredentialId;

    const planIssue = validatePostFollowUpPlan({
      action: row.action as PostFollowUpAction,
      commentary,
      missedTimePolicy,
      missedTimeWindowMinutes,
      timing: { delayMinutes, scheduledAt },
    });
    if (planIssue) {
      throw new BadRequestException(planIssue);
    }
    const destinationBrandId =
      destinationCredentialId === row.destinationCredentialId
        ? row.destinationBrandId
        : await this.requireDestination(
            organizationId,
            await this.loadSource(row),
            row.action,
            destinationCredentialId,
            allowed,
          );

    const next = {
      action: row.action,
      commentary,
      delayMinutes,
      destinationCredentialId,
      missedTimePolicy,
      missedTimeWindowMinutes,
      scheduledAt,
      sourcePostId: row.sourcePostId,
    };
    const isReviewedAsIs =
      row.approvalFingerprint !== null &&
      row.approvalFingerprint === computePostFollowUpFingerprint(next);

    const updated = await this.prisma.postFollowUp.updateMany({
      data: {
        commentary,
        delayMinutes,
        destinationBrandId,
        destinationCredentialId,
        // A delay is counted from when the source went live; a change to it
        // is counted again.
        dueAt: scheduledAt ?? (isReviewedAsIs ? row.dueAt : null),
        missedTimePolicy,
        missedTimeWindowMinutes,
        scheduledAt,
        ...(isReviewedAsIs
          ? {}
          : {
              approvalFingerprint: null,
              approvedAt: null,
              approvedByUserId: null,
              failureCode: null,
              failureMessage: null,
              heldReason: null,
              status: PostFollowUpStatus.AWAITING_APPROVAL,
            }),
      },
      where: scopedWhere(organizationId, {
        id,
        status: row.status,
        updatedAt: row.updatedAt,
      }),
    });
    if (updated.count !== 1) {
      throw new ConflictException(
        'The follow-up changed while you were editing it. Reload it and try again.',
      );
    }
    return this.get(organizationId, id, allowed);
  }

  /**
   * Approves exactly what the person reviewed. The fingerprint they send is
   * the one the follow-up had when they read it: if anything changed since,
   * the approval is refused and nothing is scheduled.
   */
  async approve(
    organizationId: string,
    userId: string,
    id: string,
    reviewFingerprint: string,
    allowed?: readonly string[],
  ): Promise<IPostFollowUp> {
    const row = await this.requireOpenRow(organizationId, id, allowed);
    if (row.status === PostFollowUpStatus.MANUAL_TASK) {
      throw new BadRequestException(
        'This follow-up is a manual task. Post it by hand and mark it done.',
      );
    }
    const current = computePostFollowUpFingerprint(row);
    if (current !== reviewFingerprint) {
      throw new ConflictException(
        'The follow-up changed since you reviewed it. Review it again before approving.',
      );
    }
    const source = await this.loadSource(row);
    const state = evaluatePostFollowUpSource(this.sourceFacts(source));
    if (state.kind === 'dead') {
      throw new BadRequestException(state.reason);
    }

    const dueAt =
      state.kind === 'live'
        ? resolvePostFollowUpDueAt(
            {
              delayMinutes: row.delayMinutes,
              scheduledAt: row.scheduledAt,
            },
            state.publishedAt,
          )
        : row.scheduledAt;

    const updated = await this.prisma.postFollowUp.updateMany({
      data: {
        approvalFingerprint: current,
        approvedAt: new Date(),
        approvedByUserId: userId,
        dueAt,
        failureCode: null,
        failureMessage: null,
        heldReason: null,
        status: PostFollowUpStatus.SCHEDULED,
      },
      where: scopedWhere(organizationId, {
        id,
        // The source lookup yields to concurrent edits. Match the reviewed
        // fields in the write itself, even for edits in the same millisecond.
        commentary: row.commentary,
        delayMinutes: row.delayMinutes,
        destinationBrandId: row.destinationBrandId,
        destinationCredentialId: row.destinationCredentialId,
        missedTimePolicy: row.missedTimePolicy,
        missedTimeWindowMinutes: row.missedTimeWindowMinutes,
        scheduledAt: row.scheduledAt,
        status: {
          in: [PostFollowUpStatus.AWAITING_APPROVAL, PostFollowUpStatus.HELD],
        },
      }),
    });
    if (updated.count !== 1) {
      throw new ConflictException(
        'The follow-up is not waiting for approval any more.',
      );
    }
    return this.get(organizationId, id, allowed);
  }

  /** Cancels a follow-up that has not published. It never sends anything. */
  async cancel(
    organizationId: string,
    id: string,
    allowed?: readonly string[],
  ): Promise<IPostFollowUp> {
    const row = await this.requireOpenRow(organizationId, id, allowed);
    const updated = await this.prisma.postFollowUp.updateMany({
      data: { heldReason: null, status: PostFollowUpStatus.CANCELLED },
      where: scopedWhere(organizationId, {
        id,
        status: row.status,
        updatedAt: row.updatedAt,
      }),
    });
    if (updated.count !== 1) {
      throw new ConflictException(
        'This follow-up changed before cancellation. Reload it to check its status.',
      );
    }
    return this.get(organizationId, id, allowed);
  }

  /**
   * Closes a manual task: the person posted it by hand, or dropped it. Genfeed
   * records the outcome and nothing else; it cannot see what was posted.
   */
  async resolveManual(
    organizationId: string,
    id: string,
    outcome: ManualFollowUpOutcome,
    allowed?: readonly string[],
  ): Promise<IPostFollowUp> {
    const row = await this.requireRow(organizationId, id, allowed);
    if (row.status !== PostFollowUpStatus.MANUAL_TASK) {
      throw new BadRequestException(
        'Only a manual task can be closed this way.',
      );
    }
    const receipt = {
      ...(isRecord(row.receipt) ? row.receipt : {}),
      manualOutcome: outcome,
      manualOutcomeAt: new Date().toISOString(),
    };
    const updated = await this.prisma.postFollowUp.updateMany({
      data: {
        publishedAt: outcome === 'posted' ? new Date() : null,
        receipt: toPrismaJson(receipt),
        status:
          outcome === 'posted'
            ? PostFollowUpStatus.PUBLISHED
            : PostFollowUpStatus.CANCELLED,
      },
      where: scopedWhere(organizationId, {
        id,
        status: PostFollowUpStatus.MANUAL_TASK,
        updatedAt: row.updatedAt,
      }),
    });
    if (updated.count !== 1) {
      throw new ConflictException(
        'This manual task changed. Reload it to check the outcome.',
      );
    }
    return this.get(organizationId, id, allowed);
  }

  private async requireRow(
    organizationId: string,
    id: string,
    allowed?: readonly string[],
  ): Promise<PostFollowUp> {
    const row = await this.prisma.postFollowUp.findFirst({
      where: scopedWhere(organizationId, { id }),
    });
    if (!row) {
      throw new NotFoundException('Post follow-up', id);
    }
    assertBrandAccess(allowed, row.brandId, row.destinationBrandId);
    return row;
  }

  private async requireOpenRow(
    organizationId: string,
    id: string,
    allowed?: readonly string[],
  ): Promise<PostFollowUp> {
    const row = await this.requireRow(organizationId, id, allowed);
    if (
      !POST_FOLLOW_UP_OPEN_STATUSES.includes(row.status as PostFollowUpStatus)
    ) {
      throw new BadRequestException(
        `A ${row.status} follow-up can no longer be changed.`,
      );
    }
    return row;
  }

  private async requireSource(
    organizationId: string,
    sourcePostId: string,
  ): Promise<SourceForSupport> {
    const source = await this.prisma.post.findFirst({
      select: {
        brandId: true,
        externalId: true,
        id: true,
        ingredientLinks: orderedPostIngredientLinks({ select: { id: true } }),
        isDeleted: true,
        platform: true,
        publicationDate: true,
        publishedAt: true,
        targetExecutionState: true,
      },
      where: scopedWhere(organizationId, { id: sourcePostId }),
    });
    if (!source) {
      throw new NotFoundException('Source post', sourcePostId);
    }
    assertPlatformAvailable(source.platform);
    return source as unknown as SourceForSupport;
  }

  private async requireDestination(
    organizationId: string,
    source: SourceForSupport,
    action: string,
    credentialId: string,
    allowed?: readonly string[],
  ): Promise<string> {
    const credential = await this.prisma.credential.findFirst({
      select: { brandId: true, platform: true, isConnected: true },
      where: scopedWhere(organizationId, { id: credentialId }),
    });
    if (
      !credential?.brandId ||
      (credential.brandId !== source.brandId &&
        !(
          action === PostFollowUpAction.QUOTE &&
          isXPlatform(source.platform) &&
          credential.isConnected &&
          isXPlatform(credential.platform)
        ))
    ) {
      throw new BadRequestException(
        'The destination account is not connected to this brand or eligible for an X quote.',
      );
    }
    assertBrandAccess(allowed, credential.brandId);
    assertPlatformAvailable(credential.platform);
    return credential.brandId;
  }

  private async loadSource(row: PostFollowUp): Promise<SourceForSupport> {
    // The source is in the follow-up's own organization by the composite key.
    return this.requireSource(row.organizationId, row.sourcePostId);
  }

  private sourceFacts(source: SourceForSupport) {
    return {
      executionState: source.targetExecutionState,
      externalId: source.externalId,
      isDeleted: source.isDeleted,
      publicationDate: source.publicationDate,
      publishedAt: source.publishedAt,
    };
  }

  private async toViews(
    organizationId: string,
    rows: PostFollowUp[],
  ): Promise<IPostFollowUp[]> {
    if (rows.length === 0) {
      return [];
    }
    // tenant-scope-ignore: a deleted source must still be read, so the follow-up can say why it will not send
    const sources = await this.prisma.post.findMany({
      select: {
        brandId: true,
        externalId: true,
        id: true,
        ingredientLinks: orderedPostIngredientLinks({ select: { id: true } }),
        isDeleted: true,
        platform: true,
        publicationDate: true,
        publishedAt: true,
        targetExecutionState: true,
      },
      where: {
        id: { in: [...new Set(rows.map((row) => row.sourcePostId))] },
        organizationId,
      },
    });
    const byId = new Map(
      sources.map((source) => [
        source.id,
        source as unknown as SourceForSupport,
      ]),
    );
    const entitlement =
      await this.xQuoteEntitlement.resolveForOrganization(organizationId);
    // tenant-scope-ignore: a disconnected account must still be read, so the follow-up can name its network
    const credentials = await this.prisma.credential.findMany({
      select: { id: true, platform: true },
      where: {
        id: {
          in: [...new Set(rows.map((row) => row.destinationCredentialId))],
        },
        organizationId,
      },
    });
    const platformById = new Map(
      credentials.map((credential) => [credential.id, credential.platform]),
    );
    const visibleRows = withoutHiddenYoutube(
      withoutHiddenYoutube(rows, (row) => byId.get(row.sourcePostId)?.platform),
      (row) => platformById.get(row.destinationCredentialId),
    );
    return visibleRows.map((row) => {
      const source = byId.get(row.sourcePostId);
      if (!source) {
        throw new NotFoundException('Source post', row.sourcePostId);
      }
      return this.project(
        row,
        source,
        platformById.get(row.destinationCredentialId) ?? null,
        entitlement,
      );
    });
  }

  private async toView(
    row: PostFollowUp,
    source: SourceForSupport,
  ): Promise<IPostFollowUp> {
    const [entitlement, credential] = await Promise.all([
      this.xQuoteEntitlement.resolveForOrganization(row.organizationId),
      this.prisma.credential.findFirst({
        select: { platform: true },
        where: scopedWhere(row.organizationId, {
          id: row.destinationCredentialId,
        }),
      }),
    ]);
    return this.project(row, source, credential?.platform ?? null, entitlement);
  }

  private project(
    row: PostFollowUp,
    source: SourceForSupport,
    destinationPlatform: string | null,
    xQuoteEntitlement: boolean | null,
  ): IPostFollowUp {
    const support = resolvePostFollowUpSupport({
      action: row.action as PostFollowUpAction,
      destinationPlatform:
        fromPrismaCredentialPlatform(destinationPlatform ?? '') ?? '',
      sourceMediaCount: source.ingredientLinks.length,
      sourcePlatform: source.platform ?? '',
      xQuoteEntitlement,
    });
    const reviewFingerprint = computePostFollowUpFingerprint(row);
    return {
      action: row.action as PostFollowUpAction,
      approvalCurrent: row.approvalFingerprint === reviewFingerprint,
      approvedAt: row.approvedAt?.toISOString() ?? null,
      attempts: row.attempts,
      brandId: row.brandId,
      commentary: row.commentary,
      createdAt: row.createdAt.toISOString(),
      delayMinutes: row.delayMinutes,
      delivery: support.delivery,
      destinationBrandId: row.destinationBrandId,
      destinationCredentialId: row.destinationCredentialId,
      dueAt: row.dueAt?.toISOString() ?? null,
      externalId: row.externalId,
      failureCode: row.failureCode,
      failureMessage: row.failureMessage,
      heldReason: row.heldReason,
      id: row.id,
      isDeleted: row.isDeleted,
      missedTimePolicy: row.missedTimePolicy as PostFollowUpMissedTimePolicy,
      missedTimeWindowMinutes: row.missedTimeWindowMinutes,
      organizationId: row.organizationId,
      publishedAt: row.publishedAt?.toISOString() ?? null,
      receipt: isRecord(row.receipt) ? row.receipt : {},
      reviewFingerprint,
      scheduledAt: row.scheduledAt?.toISOString() ?? null,
      sourcePostId: row.sourcePostId,
      status: row.status as PostFollowUpStatus,
      support: support.support,
      supportReason: support.reason,
      updatedAt: row.updatedAt.toISOString(),
      url: row.url,
    };
  }
}
