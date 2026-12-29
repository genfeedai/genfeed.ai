import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { OrganizationDocument } from '@api/collections/organizations/schemas/organization.schema';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { computePostFollowUpFingerprint } from '@api/collections/post-follow-ups/services/post-follow-up.util';
import { XQuoteEntitlementService } from '@api/collections/post-follow-ups/services/x-quote-entitlement.service';
import { orderedPostIngredientLinks } from '@api/collections/posts/services/post-ingredient-links.util';
import { PUBLISHED_AND_LIVE_WHERE } from '@api/collections/posts/services/post-provider-draft.filter';
import { isXPlatform } from '@api/common/subscriptions/x-posting-billing-gate.service';
import {
  type CredentialDocument,
  type FollowUpPublishContext,
  type PublishResult,
  SERVER_TOKENS,
  type ServerCredentialStore,
  type ServerPublisherFactory,
  scopedWhere,
} from '@api/index';
import {
  type CredentialPlatform,
  fromPrismaCredentialPlatform,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  postExecutionStateReadFilter,
  resolveChannelTargetSettings,
} from '@genfeedai/contracts/api-types/contracts';
import {
  buildPostFollowUpManualTask,
  decidePostFollowUpTime,
  evaluatePostFollowUpSource,
  type PostFollowUpAction,
  PostFollowUpMissedTimePolicy,
  PostFollowUpStatus,
  resolvePostFollowUpDueAt,
  resolvePostFollowUpSupport,
} from '@genfeedai/contracts/api-types/contracts/post-follow-up.contract';
import { type PostFollowUp, toPrismaJson } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { PrismaService } from '@libs/prisma/prisma.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import {
  classifyFollowUpFailure,
  type PostFollowUpFailure,
} from '@workers/services/post-follow-up-outcome.util';
import { SCHEDULED_POST_RETRY_BACKOFF_SECONDS } from '@workers/services/scheduled-post.constants';
import {
  POST_FOLLOW_UP_SWEEP_LOCK_KEY,
  type ScheduledPostSweepLease,
  ScheduledPostSweepLockService,
} from '@workers/services/scheduled-post-sweep-lock.service';
import { ScheduledPostXBilling } from '@workers/services/scheduled-post-x-billing';

const MAX_FOLLOW_UPS_PER_SWEEP = 200;
/** A follow-up claimed this long ago and never finished: its outcome is unknown. */
const STUCK_PUBLISHING_MS = 15 * 60 * 1000;

function loadSourcePost(prisma: PrismaService, row: PostFollowUp) {
  // tenant-scope-ignore: a deleted source must still be read, so the follow-up is held with the reason
  return prisma.post.findFirst({
    select: {
      externalId: true,
      externalShortcode: true,
      id: true,
      ingredientLinks: orderedPostIngredientLinks({
        select: { category: true, id: true },
      }),
      isDeleted: true,
      platform: true,
      publicationDate: true,
      publishedAt: true,
      targetExecutionState: true,
      targetSettings: true,
      url: true,
    },
    where: { id: row.sourcePostId, organizationId: row.organizationId },
  });
}

type SourcePost = NonNullable<Awaited<ReturnType<typeof loadSourcePost>>>;

function buildFollowUpContext(input: {
  action: PostFollowUpAction;
  credential: CredentialDocument;
  destinationPlatform: CredentialPlatform;
  organization: OrganizationDocument;
  row: PostFollowUp;
  source: SourcePost;
}): FollowUpPublishContext {
  const { action, credential, destinationPlatform, organization, row, source } =
    input;
  return {
    action,
    brandId: row.destinationBrandId,
    commentary: row.commentary,
    credential,
    followUpId: row.id,
    organization,
    organizationId: row.organizationId,
    settings: resolveChannelTargetSettings(
      destinationPlatform,
      source.targetSettings,
    ),
    source: {
      externalId: source.externalId as string,
      externalShortcode: source.externalShortcode,
      ingredients: source.ingredientLinks.map((link) => ({
        category: String(link.ingredient.category),
        id: link.ingredient.id,
      })),
      isVideo: source.ingredientLinks.some(
        (link) => String(link.ingredient.category).toLowerCase() === 'video',
      ),
      postId: source.id,
      url: source.url,
    },
  };
}

function buildPublishedReceipt(input: {
  action: PostFollowUpAction;
  dueAt: Date;
  isLate: boolean;
  result: PublishResult;
  row: PostFollowUp;
  source: SourcePost;
}): Record<string, unknown> {
  const { action, dueAt, isLate, result, row, source } = input;
  return {
    action,
    destinationCredentialId: row.destinationCredentialId,
    dueAt: dueAt.toISOString(),
    isLate,
    resultExternalId: result.externalId,
    sourceExternalId: source.externalId,
    sourcePostId: source.id,
    url: result.url,
  };
}

/**
 * Sends approved follow-ups: a quote, repost, reshare or Story promotion of a
 * source post that has gone live.
 *
 * Each sweep reads the source's real state. A follow-up goes out only when its
 * source is published with a provider id, its reviewed time has come, and its
 * approval still matches what is stored. A source that failed or was cancelled
 * holds it. A time that passed follows the reviewed missed-time policy, never
 * an arbitrary late send. The claim is a single guarded update, so two workers
 * and a restart cannot send one follow-up twice, and a follow-up whose outcome
 * is unknown is held, never retried.
 */
@Injectable()
export class PostFollowUpDeliveryService {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly logger: LoggerService,
    private readonly prisma: PrismaService,
    private readonly organizationsService: OrganizationsService,
    @Inject(SERVER_TOKENS.credentials)
    private readonly credentialsService: ServerCredentialStore,
    @Inject(SERVER_TOKENS.publisherFactory)
    private readonly publisherFactory: ServerPublisherFactory,
    private readonly sweepLock: ScheduledPostSweepLockService,
    private readonly xBilling: ScheduledPostXBilling,
    private readonly xQuoteEntitlement: XQuoteEntitlementService,
    private readonly brandAccess: BrandAccessService,
  ) {}

  async deliverDueFollowUps(): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    let lease: ScheduledPostSweepLease | null = null;
    try {
      lease = await this.sweepLock.acquire(POST_FOLLOW_UP_SWEEP_LOCK_KEY);
      if (!lease) {
        this.logger.log(`${url} sweep skipped: a run is still going`);
        return;
      }
      await this.holdStuckPublishing(url);
      await this.sweep(lease, url);
    } catch (error: unknown) {
      this.logger.error(`${url} sweep failed`, {
        error: getErrorMessage(error, { fallback: () => 'Unknown error' }),
      });
    } finally {
      await lease?.release();
    }
  }

  private async sweep(
    lease: ScheduledPostSweepLease,
    url: string,
  ): Promise<void> {
    const now = new Date();
    const retryAfter = new Date(
      now.getTime() - SCHEDULED_POST_RETRY_BACKOFF_SECONDS * 1000,
    );
    // tenant-scope-ignore: cross-organization sweep; every later read and write of a follow-up is scoped with its own organizationId
    const rows = await this.prisma.postFollowUp.findMany({
      orderBy: [
        { dueAt: { nulls: 'first', sort: 'asc' } },
        { createdAt: 'asc' },
      ],
      take: MAX_FOLLOW_UPS_PER_SWEEP,
      where: {
        isDeleted: false,
        OR: [{ lastAttemptAt: null }, { lastAttemptAt: { lte: retryAfter } }],
        // A batch of unpublished sources with no dueAt would otherwise fill
        // every sweep. Keep terminal failures so they can be held for review.
        sourcePost: {
          is: {
            OR: [
              { isDeleted: true },
              // A source the provider still holds as a draft is not out yet.
              PUBLISHED_AND_LIVE_WHERE,
              postExecutionStateReadFilter([
                TargetExecutionState.FAILED,
                TargetExecutionState.CANCELLED,
                TargetExecutionState.SKIPPED,
              ]),
            ],
          },
        },
        status: PostFollowUpStatus.SCHEDULED,
      },
    });
    if (rows.length === 0) {
      return;
    }
    const entitlement = await this.xQuoteEntitlement.resolve();

    for (const row of rows) {
      if (!(await lease.extend())) {
        this.logger.warn(`${url} sweep lost its lock; stopping`);
        return;
      }
      try {
        await this.process(row, now, entitlement, url);
      } catch (error: unknown) {
        // One follow-up's fault never stops the rest.
        this.logger.error(`${url} follow-up failed to process`, {
          error: getErrorMessage(error, { fallback: () => 'Unknown error' }),
          followUpId: row.id,
        });
      }
    }
  }

  private async process(
    row: PostFollowUp,
    now: Date,
    entitlement: boolean | null,
    url: string,
  ): Promise<void> {
    const source = await loadSourcePost(this.prisma, row);
    if (!source) {
      await this.hold(row, 'The source post could not be found.');
      return;
    }
    const sourceState = evaluatePostFollowUpSource({
      executionState: source.targetExecutionState,
      externalId: source.externalId,
      isDeleted: source.isDeleted,
      publicationDate: source.publicationDate,
      publishedAt: source.publishedAt,
    });
    if (sourceState.kind === 'dead') {
      await this.hold(row, sourceState.reason);
      return;
    }
    if (sourceState.kind === 'pending') {
      return;
    }

    // What is stored must still be what was approved.
    if (row.approvalFingerprint !== computePostFollowUpFingerprint(row)) {
      await this.update(row, {
        approvalFingerprint: null,
        approvedAt: null,
        heldReason:
          'It changed after it was approved, so it needs a new review.',
        status: PostFollowUpStatus.AWAITING_APPROVAL,
      });
      return;
    }

    const dueAt =
      row.dueAt ??
      resolvePostFollowUpDueAt(
        { delayMinutes: row.delayMinutes, scheduledAt: row.scheduledAt },
        sourceState.publishedAt,
      );
    if (!dueAt) {
      return;
    }
    if (!row.dueAt) {
      await this.update(row, { dueAt });
    }

    const decision = decidePostFollowUpTime({
      dueAt,
      missedTimePolicy: row.missedTimePolicy as PostFollowUpMissedTimePolicy,
      missedTimeWindowMinutes: row.missedTimeWindowMinutes,
      now,
    });
    if (decision.kind === 'wait') {
      return;
    }
    if (decision.kind === 'hold') {
      await this.hold(row, decision.reason);
      return;
    }
    if (decision.kind === 'skip') {
      await this.update(row, {
        heldReason: decision.reason,
        status: PostFollowUpStatus.CANCELLED,
      });
      return;
    }

    await this.deliver(row, source, dueAt, decision.isLate, entitlement, url);
  }

  private async deliver(
    row: PostFollowUp,
    source: SourcePost,
    dueAt: Date,
    isLate: boolean,
    entitlement: boolean | null,
    url: string,
  ): Promise<void> {
    if (!(await this.approverMayPublish(row))) {
      await this.hold(
        row,
        'The person who approved it can no longer publish to the destination brand. Ask someone who can to approve it again.',
      );
      return;
    }

    const [credentialRecord, organizationRecord] = await Promise.all([
      this.credentialsService.findOne({
        brandId: row.destinationBrandId,
        id: row.destinationCredentialId,
        isDeleted: false,
        organizationId: row.organizationId,
      }),
      this.organizationsService.findOne({
        id: row.organizationId,
        isDeleted: false,
      }),
    ]);
    const credential = credentialRecord as CredentialDocument | null;
    const organization = organizationRecord as OrganizationDocument | null;
    if (!credential || !organization) {
      await this.hold(
        row,
        'The destination account is no longer connected. Reconnect it, then approve again.',
      );
      return;
    }

    const sourcePlatform = fromPrismaCredentialPlatform(source.platform ?? '');
    const destinationPlatform = fromPrismaCredentialPlatform(
      String(credential.platform ?? ''),
    );
    if (!sourcePlatform || !destinationPlatform) {
      await this.hold(row, 'The network of this follow-up is not supported.');
      return;
    }

    const action = row.action as PostFollowUpAction;
    const mediaCount = source.ingredientLinks.length;
    const support = resolvePostFollowUpSupport({
      action,
      destinationPlatform,
      sourceMediaCount: mediaCount,
      sourcePlatform,
      xQuoteEntitlement: entitlement,
    });
    const publisher = this.publisherFactory.getPublisher(destinationPlatform);
    const publishFollowUp = publisher?.publishFollowUp?.bind(publisher);
    const takesAction =
      !!publishFollowUp &&
      publisher?.followUpActions?.includes(action) === true;

    if (support.delivery === 'manual' || !takesAction || !publishFollowUp) {
      await this.toManualTask(row, source, support.reason, null, mediaCount);
      return;
    }

    if (isXPlatform(destinationPlatform)) {
      const refusal = await this.xBilling.checkCanPublish({
        organizationId: row.organizationId,
        platform: destinationPlatform,
        postId: row.id,
        texts: [row.commentary],
        url,
      });
      if (refusal) {
        await this.hold(row, refusal.message);
        return;
      }
    }

    if (!(await this.claim(row))) {
      return;
    }
    const attempts = row.attempts + 1;
    const claimed = { ...row, attempts, status: PostFollowUpStatus.PUBLISHING };

    const context = buildFollowUpContext({
      action,
      credential,
      destinationPlatform,
      organization,
      row,
      source,
    });

    let result: PublishResult;
    try {
      result = await publishFollowUp(context);
    } catch (error: unknown) {
      await this.settleFailure(
        claimed,
        source,
        mediaCount,
        classifyFollowUpFailure({ attempts, error }),
        support.reason,
      );
      return;
    }

    if (!result.success || !result.externalId) {
      await this.settleFailure(
        claimed,
        source,
        mediaCount,
        classifyFollowUpFailure({ attempts, result }),
        support.reason,
      );
      return;
    }

    await this.update(claimed, {
      externalId: result.externalId,
      failureCode: null,
      failureMessage: null,
      heldReason: null,
      publishedAt: new Date(),
      receipt: toPrismaJson(
        buildPublishedReceipt({ action, dueAt, isLate, result, row, source }),
      ),
      status: PostFollowUpStatus.PUBLISHED,
      url: result.url,
    });
    this.logger.log(`${url} follow-up published`, {
      action,
      followUpId: row.id,
      isLate,
    });

    if (isXPlatform(destinationPlatform)) {
      // Billing never fails a follow-up the network already took.
      await this.xBilling.chargePublished({
        brandId: row.destinationBrandId,
        organizationId: row.organizationId,
        postId: `follow-up:${row.id}`,
        text: row.commentary,
        userId: row.approvedByUserId ?? row.createdByUserId,
      });
    }
  }

  /** Brand assignments and roles can change between approval and delivery. */
  private async approverMayPublish(row: PostFollowUp): Promise<boolean> {
    try {
      await this.brandAccess.assertDistribution(
        {
          organizationId: row.organizationId,
          userId: row.approvedByUserId ?? '',
        },
        row.destinationBrandId,
      );
      return true;
    } catch (error: unknown) {
      if (error instanceof ForbiddenException) return false;
      throw error;
    }
  }

  /** The claim: only a follow-up still SCHEDULED is taken, and only once. */
  private async claim(row: PostFollowUp): Promise<boolean> {
    const claim = await this.prisma.postFollowUp.updateMany({
      data: {
        attempts: { increment: 1 },
        lastAttemptAt: new Date(),
        status: PostFollowUpStatus.PUBLISHING,
      },
      where: scopedWhere(row.organizationId, {
        id: row.id,
        approvalFingerprint: row.approvalFingerprint,
        attempts: row.attempts,
        status: PostFollowUpStatus.SCHEDULED,
      }),
    });
    return claim.count === 1;
  }

  private async settleFailure(
    row: PostFollowUp,
    source: SourcePost,
    mediaCount: number,
    failure: PostFollowUpFailure,
    supportReason: string,
  ): Promise<void> {
    switch (failure.kind) {
      case 'retry':
        await this.update(row, {
          failureCode: failure.code,
          failureMessage: failure.message,
          status: PostFollowUpStatus.SCHEDULED,
        });
        return;
      case 'unknown':
        await this.update(row, {
          failureCode: failure.code,
          failureMessage: failure.message,
          heldReason: failure.message,
          status: PostFollowUpStatus.HELD,
        });
        return;
      case 'manual':
        await this.toManualTask(
          row,
          source,
          failure.message || supportReason,
          failure,
          mediaCount,
        );
        return;
      default:
        await this.update(row, {
          failureCode: failure.code,
          failureMessage: failure.message,
          status: PostFollowUpStatus.FAILED,
        });
    }
  }

  /**
   * The API cannot send this one. It becomes a clearly marked task with the
   * prepared copy, source link and media. It is never published for the
   * person.
   */
  private async toManualTask(
    row: PostFollowUp,
    source: SourcePost,
    reason: string,
    failure: PostFollowUpFailure | null,
    mediaCount: number,
  ): Promise<void> {
    const task = buildPostFollowUpManualTask({
      action: row.action as PostFollowUpAction,
      commentary: row.commentary,
      reason,
      sourceExternalId: source.externalId as string,
      sourceMediaCount: mediaCount,
      sourcePlatform: fromPrismaCredentialPlatform(source.platform ?? '') ?? '',
      sourceUrl: source.url,
    });
    await this.update(row, {
      failureCode: failure?.code ?? null,
      failureMessage: failure?.message ?? null,
      heldReason: reason,
      receipt: toPrismaJson({ manualTask: task }),
      status: PostFollowUpStatus.MANUAL_TASK,
    });
  }

  /**
   * A follow-up claimed long ago and never settled lost its worker mid-send.
   * It may have gone out, so it is held for the person, never sent again.
   */
  private async holdStuckPublishing(url: string): Promise<void> {
    const cutoff = new Date(Date.now() - STUCK_PUBLISHING_MS);
    const reason =
      'The worker stopped while sending it, so it may or may not have gone out. Check the destination account before sending it again.';
    // tenant-scope-ignore: cross-organization recovery of follow-ups stuck mid-send
    const stuck = await this.prisma.postFollowUp.updateMany({
      data: {
        failureCode: 'outcome_unknown',
        failureMessage: reason,
        heldReason: reason,
        status: PostFollowUpStatus.HELD,
      },
      where: {
        isDeleted: false,
        lastAttemptAt: { lt: cutoff },
        status: PostFollowUpStatus.PUBLISHING,
      },
    });
    if (stuck.count > 0) {
      this.logger.warn(`${url} held follow-ups stuck mid-send`, {
        count: stuck.count,
      });
    }
  }

  private async hold(row: PostFollowUp, reason: string): Promise<void> {
    await this.update(row, {
      heldReason: reason,
      status: PostFollowUpStatus.HELD,
    });
  }

  /** A stale sweep cannot settle a different plan or a later delivery attempt. */
  private async update(
    row: PostFollowUp,
    data: Parameters<PrismaService['postFollowUp']['updateMany']>[0]['data'],
  ): Promise<void> {
    await this.prisma.postFollowUp.updateMany({
      data,
      where: scopedWhere(row.organizationId, {
        id: row.id,
        approvalFingerprint: row.approvalFingerprint,
        attempts: row.attempts,
        status: row.status,
      }),
    });
  }
}
