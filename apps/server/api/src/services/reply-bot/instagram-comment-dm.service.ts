import { BotActivitiesService } from '@api/collections/bot-activities/services/bot-activities.service';
import { ProcessedTweetsService } from '@api/collections/processed-tweets/services/processed-tweets.service';
import type { ReplyBotConfigDocument } from '@api/collections/reply-bot-configs/schemas/reply-bot-config.schema';
import { ReplyBotConfigsService } from '@api/collections/reply-bot-configs/services/reply-bot-configs.service';
import type { InstagramCommentEvent } from '@api/collections/social-inbox/services/instagram-webhook.util';
import { assertSenderPublishesBrand } from '@api/publish-approvals/publish-approval-authorization';
import { InstagramService } from '@api/services/integrations/instagram/services/instagram.service';
import {
  matchesCommentKeywords,
  renderDmTemplate,
} from '@api/services/reply-bot/instagram-comment-dm.util';
import { InstagramCommentDmQueueService } from '@api/services/reply-bot/instagram-comment-dm-queue.service';
import { RateLimitService } from '@api/services/reply-bot/rate-limit.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  BotActivitySkipReason,
  BotActivityStatus,
  ReplyBotType,
} from '@genfeedai/contracts';
import type { InstagramCommentDmJobData } from '@genfeedai/contracts/queue';
import { CredentialPlatform as PrismaCredentialPlatform } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { ForbiddenException, Injectable } from '@nestjs/common';

const MAX_ACCOUNT_OWNERS = 20;

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
/**
 * Meta accepts one private reply per commenter, within 7 days of the comment.
 *
 * @see https://developers.facebook.com/documentation/instagram-platform/private-replies
 */
const PRIVATE_REPLY_WINDOW_MS = 7 * 24 * HOUR_MS;
/** How long a comment waits when a check gave no answer. */
const CHECK_RETRY_MS = 15 * MINUTE_MS;

interface CommentOwner {
  brandId: string;
  id: string;
  organizationId: string;
  userId: string;
}

interface CommentActivity {
  dmSent?: boolean;
  dmText?: string;
  errorMessage?: string;
  skipReason?: BotActivitySkipReason;
  status: BotActivityStatus;
}

interface HeldOutcome {
  kind: 'held';
  reason: string;
  retryAt: Date;
}

type CommentOutcome =
  /** Another run holds the claim on this comment. */
  | { kind: 'claimed' }
  | HeldOutcome
  | {
      activity: CommentActivity;
      /** A message was handed to Instagram, or refused after the claims. */
      isAttempted: boolean;
      isSent: boolean;
      kind: 'recorded';
    };

const EXPIRED: CommentActivity = {
  errorMessage:
    'Not sent: Instagram accepts a private reply only within 7 days of the comment',
  skipReason: BotActivitySkipReason.RATE_LIMITED,
  status: BotActivityStatus.SKIPPED,
};

const ALREADY_ANSWERED: CommentActivity = {
  skipReason: BotActivitySkipReason.ALREADY_PROCESSED,
  status: BotActivityStatus.SKIPPED,
};

const NO_LONGER_MATCHES: CommentActivity = {
  errorMessage: 'The rule no longer matches the comment',
  skipReason: BotActivitySkipReason.FILTERED_OUT,
  status: BotActivityStatus.SKIPPED,
};

function dropped(activity: Omit<CommentActivity, 'status'>): CommentOutcome {
  return {
    activity: { ...activity, status: BotActivityStatus.SKIPPED },
    isAttempted: false,
    isSent: false,
    kind: 'recorded',
  };
}

function replyDeadline(writtenAt: Date = new Date()): Date {
  return new Date(writtenAt.getTime() + PRIVATE_REPLY_WINDOW_MS);
}

/**
 * Spreads comments that become due together, so they do not all come back in the
 * same second. The spread grows with the time a comment has waited, from a
 * minute to an hour: a long queue asks less often. It never costs a comment its
 * last chance before the deadline.
 */
function spreadOut(retryAt: Date, event: InstagramCommentEvent): Date {
  const waited = Date.now() - (event.notifiedAt?.getTime() ?? Date.now());
  const spread = Math.min(Math.max(waited, MINUTE_MS), HOUR_MS);
  const lastChance = replyDeadline(event.notifiedAt).getTime() - MINUTE_MS;
  return new Date(
    Math.max(
      retryAt.getTime(),
      Math.min(retryAt.getTime() + Math.random() * spread, lastChance),
    ),
  );
}

function retryLater(reason: string, event: InstagramCommentEvent): HeldOutcome {
  return {
    kind: 'held',
    reason,
    retryAt: spreadOut(new Date(Date.now() + CHECK_RETRY_MS), event),
  };
}

function commentKey(event: InstagramCommentEvent): string {
  return `comment:${event.commentId}`;
}

function commenterKey(event: InstagramCommentEvent): string {
  return `commenter:${event.mediaId}:${event.fromId}`;
}

/**
 * Comment-to-DM: when someone comments a rule's keyword on one of the rule's
 * posts, send them a private reply (a DM tied to that comment).
 *
 * Driven by the Instagram `comments` webhook. A rule is a `ReplyBotConfig` of
 * type `comment_to_dm`: keywords in `filters`, optional post scope in
 * `filters.mediaIds`, the message in `dmConfig.template`, the sending account in
 * `credentialId`. Each comment is answered at most once, and each commenter at
 * most once per post.
 *
 * A comment the rule's cooldown or reply limit holds back waits as a pending
 * activity and one delayed job (`INSTAGRAM_COMMENT_DM_QUEUE`) that calls
 * `retryHeldComment`.
 */
@Traced()
@Injectable()
export class InstagramCommentDmService {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly botActivitiesService: BotActivitiesService,
    private readonly instagramService: InstagramService,
    private readonly logger: LoggerService,
    private readonly prisma: PrismaService,
    private readonly processedTweetsService: ProcessedTweetsService,
    private readonly queueService: InstagramCommentDmQueueService,
    private readonly rateLimitService: RateLimitService,
    private readonly replyBotConfigsService: ReplyBotConfigsService,
  ) {}

  /** Returns how many private replies were sent. Never throws: the webhook must answer 200. */
  async handleComments(
    events: readonly InstagramCommentEvent[],
  ): Promise<number> {
    let sent = 0;

    for (const event of events) {
      try {
        sent += await this.handleComment(event);
      } catch (error: unknown) {
        this.logger.error(`${this.constructorName} comment handling failed`, {
          commentId: event.commentId,
          error: error instanceof Error ? error.message : 'unknown',
        });
      }
    }

    return sent;
  }

  private async handleComment(event: InstagramCommentEvent): Promise<number> {
    // A reply inside a thread, or the account's own comment, is never a lead.
    if (event.parentId || event.fromId === event.accountId) {
      return 0;
    }

    let sent = 0;
    for (const owner of await this.findOwners(event.accountId)) {
      sent += await this.handleForOwner(owner, event);
    }
    return sent;
  }

  private async findOwners(accountId: string): Promise<CommentOwner[]> {
    // tenant-scope-ignore: Meta supplies only the Instagram account id in a signature-verified delivery, so this cross-tenant routing lookup returns the owning organizationId and everything below is pinned to that resolved tenant
    const credentials = await this.prisma.credential.findMany({
      select: { brandId: true, id: true, organizationId: true, userId: true },
      where: {
        externalId: accountId,
        isConnected: true,
        isDeleted: false,
        platform: PrismaCredentialPlatform.INSTAGRAM,
      },
      // One Instagram account is connected by a handful of tenants at most.
      take: MAX_ACCOUNT_OWNERS,
    });

    return credentials.flatMap((credential) =>
      credential.organizationId && credential.brandId && credential.userId
        ? [
            {
              brandId: credential.brandId,
              id: credential.id,
              organizationId: credential.organizationId,
              userId: credential.userId,
            },
          ]
        : [],
    );
  }

  private async handleForOwner(
    owner: CommentOwner,
    event: InstagramCommentEvent,
  ): Promise<number> {
    const rules = await this.replyBotConfigsService.findActiveCommentToDmRules(
      owner.organizationId,
      owner.brandId,
    );
    const rule = rules.find((candidate) =>
      this.ruleMatches(candidate, owner, event),
    );
    if (!rule) {
      return 0;
    }

    const outcome = await this.answer(owner, rule, event, false);
    if (outcome.kind === 'held') {
      await this.hold(owner, rule.id, event, outcome);
      return 0;
    }
    if (outcome.kind === 'recorded') {
      await this.recordOutcome(owner, rule.id, event, outcome.activity);
    }
    return outcome.kind === 'recorded' && outcome.isSent ? 1 : 0;
  }

  /**
   * Tries a held-back comment again (#15258). Returns when to try once more, or
   * `null` when the comment is settled. Everything is read again within the
   * job's organization: the rule, its template, the account and the comment.
   */
  async retryHeldComment(
    data: InstagramCommentDmJobData,
  ): Promise<Date | null> {
    const event: InstagramCommentEvent = {
      ...data.comment,
      notifiedAt: new Date(data.comment.notifiedAt),
    };
    const owner: CommentOwner = {
      brandId: data.brandId,
      id: data.credentialId,
      organizationId: data.organizationId,
      userId: data.userId,
    };

    try {
      const outcome = await this.answerHeldComment(owner, data.ruleId, event);
      if (outcome.kind === 'held') {
        if (outcome.retryAt < replyDeadline(event.notifiedAt)) {
          await this.patchWaiting(owner, data.ruleId, event, {
            errorMessage: outcome.reason,
            retryAt: outcome.retryAt,
          });
          return outcome.retryAt;
        }
        await this.settleWaiting(owner, data.ruleId, event, EXPIRED);
        return null;
      }
      if (outcome.kind === 'claimed') {
        const claimedAt = await this.processedTweetsService.findClaimedAt(
          commentKey(event),
          owner.organizationId,
          ReplyBotType.COMMENT_TO_DM,
        );
        const abandonedAt = (claimedAt?.getTime() ?? 0) + CHECK_RETRY_MS;
        if (Date.now() < abandonedAt) {
          // Another run is sending it now and records its own outcome.
          return new Date(abandonedAt);
        }
        // Still waiting this long after the claim: that run died, and nobody
        // can tell whether its message went out.
        await this.settleWaiting(owner, data.ruleId, event, {
          errorMessage:
            'The message may have been sent already, so it is not sent again',
          status: BotActivityStatus.FAILED,
        });
        return null;
      }
      if (outcome.isAttempted) {
        await this.recordOutcome(owner, data.ruleId, event, outcome.activity);
      } else {
        await this.settleWaiting(owner, data.ruleId, event, outcome.activity);
      }
      return null;
    } catch (error: unknown) {
      this.logger.error(`${this.constructorName} held comment retry failed`, {
        commentId: event.commentId,
        error: error instanceof Error ? error.message : 'unknown',
        ruleId: data.ruleId,
      });
      return new Date(Date.now() + CHECK_RETRY_MS);
    }
  }

  private async answerHeldComment(
    owner: CommentOwner,
    ruleId: string,
    event: InstagramCommentEvent,
  ): Promise<CommentOutcome> {
    if (await this.isClaimed(owner, commentKey(event))) {
      return { kind: 'claimed' };
    }
    if (Date.now() >= replyDeadline(event.notifiedAt).getTime()) {
      return dropped(EXPIRED);
    }

    const credential = await this.prisma.credential.findFirst({
      select: { id: true },
      where: {
        brandId: owner.brandId,
        id: owner.id,
        isConnected: true,
        isDeleted: false,
        organizationId: owner.organizationId,
        platform: PrismaCredentialPlatform.INSTAGRAM,
      },
    });
    if (!credential) {
      return dropped({
        errorMessage: 'The Instagram account is no longer connected',
        skipReason: BotActivitySkipReason.BOT_PAUSED,
      });
    }

    const rules = await this.replyBotConfigsService.findActiveCommentToDmRules(
      owner.organizationId,
      owner.brandId,
    );
    const rule = rules.find((candidate) => candidate.id === ruleId);
    if (!rule) {
      return dropped({
        errorMessage: 'The rule was switched off or deleted',
        skipReason: BotActivitySkipReason.BOT_PAUSED,
      });
    }
    if (!this.ruleMatches(rule, owner, event)) {
      return dropped(NO_LONGER_MATCHES);
    }

    return this.answer(owner, rule, event, true);
  }

  /**
   * Sends the rule's message for one comment, at most once. Any exit before the
   * DM is out hands the reply-limit slot and the cooldown slot back.
   */
  private async answer(
    owner: CommentOwner,
    rule: ReplyBotConfigDocument,
    event: InstagramCommentEvent,
    isRetry: boolean,
  ): Promise<CommentOutcome> {
    // Reserve the slot now, not after the send: a check that only reads lets
    // two concurrent deliveries both take the last one.
    const capacity = await this.rateLimitService.reserveCapacity(
      rule.id,
      owner.organizationId,
    );
    if (!capacity.allowed) {
      return this.heldBack(owner, event, {
        ...capacity,
        // Everybody the limit holds back becomes due together.
        retryAt: capacity.retryAt && spreadOut(capacity.retryAt, event),
      });
    }

    const person = { handle: event.fromUsername, id: event.fromId };
    let cooldownReservedAt: string | undefined;
    let isDelivered = false;
    try {
      const cooldown = await this.rateLimitService.reserveCooldown(
        rule.id,
        owner.organizationId,
        person,
      );
      if (!cooldown.allowed) {
        return await this.heldBack(owner, event, cooldown);
      }
      cooldownReservedAt = cooldown.reservedAt;

      const stop = isRetry
        ? await this.checkComment(owner, rule, event)
        : undefined;
      if (stop) {
        return stop;
      }

      const outcome = await this.claimAndSend(owner, rule, event);
      isDelivered = outcome.kind === 'recorded' && outcome.isSent;
      return outcome;
    } finally {
      if (!isDelivered) {
        await this.rateLimitService.releaseCapacity(
          owner.organizationId,
          capacity.reservationId,
        );
        await this.rateLimitService.releaseCooldown(
          rule.id,
          owner.organizationId,
          person,
          cooldownReservedAt,
        );
      }
    }
  }

  /**
   * A comment the claims would have turned away keeps that outcome: holding it
   * back would only try it again for nothing. Nothing is claimed here, so a
   * later comment still gets the DM.
   */
  private async heldBack(
    owner: CommentOwner,
    event: InstagramCommentEvent,
    refusal: { reason?: string; retryAt?: Date },
  ): Promise<CommentOutcome> {
    if (await this.isClaimed(owner, commentKey(event))) {
      return { kind: 'claimed' };
    }
    if (await this.isClaimed(owner, commenterKey(event))) {
      return dropped(ALREADY_ANSWERED);
    }
    const reason = refusal.reason ?? 'Held back';
    return refusal.retryAt
      ? { kind: 'held', reason, retryAt: refusal.retryAt }
      : dropped({
          errorMessage: reason,
          skipReason: BotActivitySkipReason.BOT_PAUSED,
        });
  }

  /**
   * Whether a held-back comment may still be answered, asked of Instagram.
   * Without an answer the comment waits again: it is never sent blind.
   */
  private async checkComment(
    owner: CommentOwner,
    rule: ReplyBotConfigDocument,
    event: InstagramCommentEvent,
  ): Promise<CommentOutcome | undefined> {
    let comment: Awaited<ReturnType<InstagramService['readComment']>>;
    try {
      comment = await this.instagramService.readComment(
        owner.organizationId,
        owner.brandId,
        event.commentId,
        owner.id,
      );
    } catch (error: unknown) {
      this.logger.warn(`${this.constructorName} comment could not be read`, {
        commentId: event.commentId,
        error: error instanceof Error ? error.message : 'unknown',
      });
      return retryLater(
        'Instagram could not confirm the comment still exists',
        event,
      );
    }

    if (!comment || comment.isHidden) {
      return dropped({
        errorMessage: 'The comment was deleted or hidden',
        skipReason: BotActivitySkipReason.FILTERED_OUT,
      });
    }
    if (
      comment.writtenAt &&
      Date.now() >= replyDeadline(comment.writtenAt).getTime()
    ) {
      return dropped(EXPIRED);
    }
    const text = comment.text ?? event.text;
    return this.ruleMatches(rule, owner, { ...event, text })
      ? undefined
      : dropped(NO_LONGER_MATCHES);
  }

  private async claimAndSend(
    owner: CommentOwner,
    rule: ReplyBotConfigDocument,
    event: InstagramCommentEvent,
  ): Promise<CommentOutcome> {
    let refusal: ForbiddenException | undefined;
    try {
      await assertSenderPublishesBrand(this.prisma, {
        actorUserId: rule.userId,
        brandId: owner.brandId,
        organizationId: owner.organizationId,
      });
    } catch (error: unknown) {
      if (!(error instanceof ForbiddenException)) {
        this.logger.error(`${this.constructorName} sender check failed`, {
          error: error instanceof Error ? error.message : 'unknown',
          ruleId: rule.id,
        });
        return retryLater('The sender could not be checked', event);
      }
      refusal = error;
    }

    // Two claims, both atomic: the comment (a replayed delivery) and the
    // commenter on this post (one DM per person, however many times they comment).
    if (!(await this.claim(owner, rule, commentKey(event)))) {
      return { kind: 'claimed' };
    }
    let isCommenterClaimed: boolean;
    try {
      isCommenterClaimed = await this.claim(owner, rule, commenterKey(event));
    } catch (error: unknown) {
      // Nothing was sent yet, so a retry may still answer this comment.
      await this.processedTweetsService.releaseClaim(
        commentKey(event),
        owner.organizationId,
        ReplyBotType.COMMENT_TO_DM,
      );
      throw error;
    }
    if (!isCommenterClaimed) {
      return dropped(ALREADY_ANSWERED);
    }

    const message = renderDmTemplate(rule.dmConfig?.template ?? '', {
      link: rule.dmConfig?.ctaLink,
      username: event.fromUsername,
    });
    try {
      if (refusal) {
        throw refusal;
      }
      await this.instagramService.sendPrivateReply(
        owner.organizationId,
        owner.brandId,
        event.commentId,
        message,
        owner.id,
      );
    } catch (error: unknown) {
      // The claims are kept on purpose: the outcome of a failed send is not
      // known, so neither a redelivery nor a retry may send it again.
      return {
        activity: {
          dmText: message,
          errorMessage: error instanceof Error ? error.message : 'unknown',
          status: BotActivityStatus.FAILED,
        },
        isAttempted: true,
        isSent: false,
        kind: 'recorded',
      };
    }

    // The DM is out; a statistics failure must not turn it into a reported miss.
    try {
      await this.replyBotConfigsService.incrementDmCounter(
        rule.id,
        owner.organizationId,
      );
    } catch (error: unknown) {
      this.logger.error(`${this.constructorName} DM counter update failed`, {
        error: error instanceof Error ? error.message : 'unknown',
        ruleId: rule.id,
      });
    }
    return {
      activity: {
        dmSent: true,
        dmText: message,
        status: BotActivityStatus.COMPLETED,
      },
      isAttempted: true,
      isSent: true,
      kind: 'recorded',
    };
  }

  /** Records that the comment waits, and queues the next try. */
  private async hold(
    owner: CommentOwner,
    ruleId: string,
    event: InstagramCommentEvent,
    held: HeldOutcome,
  ): Promise<void> {
    const notifiedAt = event.notifiedAt ?? new Date();
    if (held.retryAt >= replyDeadline(notifiedAt)) {
      await this.recordOutcome(owner, ruleId, event, EXPIRED);
      return;
    }

    try {
      // A comment delivered twice waits once: one activity, one job.
      const isFirstHold = await this.processedTweetsService.tryClaim(
        `held:${ruleId}:${event.commentId}`,
        owner.organizationId,
        ReplyBotType.COMMENT_TO_DM,
        ruleId,
      );
      if (isFirstHold) {
        await this.createActivity(owner, ruleId, event, {
          errorMessage: held.reason,
          retryAt: held.retryAt,
          status: BotActivityStatus.PENDING,
        });
      }
    } catch (error: unknown) {
      // The wait is not shown, but the comment is still tried again.
      this.logActivityFailure(event, error);
    }

    try {
      await this.queueService.schedule(
        {
          brandId: owner.brandId,
          comment: {
            accountId: event.accountId,
            commentId: event.commentId,
            fromId: event.fromId,
            fromUsername: event.fromUsername,
            mediaId: event.mediaId,
            notifiedAt: notifiedAt.toISOString(),
            text: event.text,
          },
          credentialId: owner.id,
          organizationId: owner.organizationId,
          ruleId,
          userId: owner.userId,
        },
        held.retryAt,
      );
    } catch (error: unknown) {
      this.logger.error(`${this.constructorName} retry could not be queued`, {
        commentId: event.commentId,
        error: error instanceof Error ? error.message : 'unknown',
      });
      await this.recordOutcome(owner, ruleId, event, {
        errorMessage: `${held.reason}. The retry could not be queued`,
        skipReason: BotActivitySkipReason.RATE_LIMITED,
        status: BotActivityStatus.SKIPPED,
      });
    }
  }

  private claim(
    owner: CommentOwner,
    rule: ReplyBotConfigDocument,
    key: string,
  ): Promise<boolean> {
    return this.processedTweetsService.tryClaim(
      key,
      owner.organizationId,
      ReplyBotType.COMMENT_TO_DM,
      rule.id,
    );
  }

  private isClaimed(owner: CommentOwner, key: string): Promise<boolean> {
    return this.processedTweetsService.isProcessed(
      key,
      owner.organizationId,
      ReplyBotType.COMMENT_TO_DM,
    );
  }

  private ruleMatches(
    rule: ReplyBotConfigDocument,
    owner: CommentOwner,
    event: InstagramCommentEvent,
  ): boolean {
    if (rule.credentialId !== owner.id) {
      return false;
    }
    if (rule.dmConfig?.enabled === false || !rule.dmConfig?.template?.trim()) {
      return false;
    }

    const mediaIds = rule.filters?.mediaIds ?? [];
    if (mediaIds.length > 0 && !mediaIds.includes(event.mediaId)) {
      return false;
    }

    return matchesCommentKeywords(event.text, {
      excludeKeywords: rule.filters?.excludeKeywords,
      includeKeywords: rule.filters?.includeKeywords,
    });
  }

  private patchWaiting(
    owner: CommentOwner,
    ruleId: string,
    event: InstagramCommentEvent,
    patch: Record<string, unknown>,
  ): Promise<boolean> {
    return this.botActivitiesService.patchPending(
      owner.organizationId,
      { replyBotConfigId: ruleId, triggerTweetId: event.commentId },
      patch,
    );
  }

  /** Ends the wait of a held-back comment, if it still waits. */
  private settleWaiting(
    owner: CommentOwner,
    ruleId: string,
    event: InstagramCommentEvent,
    activity: CommentActivity,
  ): Promise<boolean> {
    return this.patchWaiting(owner, ruleId, event, {
      completedAt: new Date(),
      errorMessage: undefined,
      retryAt: undefined,
      ...activity,
    });
  }

  /** One activity per comment: a waiting one is finished, not added to. */
  private async recordOutcome(
    owner: CommentOwner,
    ruleId: string,
    event: InstagramCommentEvent,
    activity: CommentActivity,
  ): Promise<void> {
    try {
      if (await this.settleWaiting(owner, ruleId, event, activity)) {
        return;
      }
    } catch (error: unknown) {
      this.logActivityFailure(event, error);
      return;
    }
    await this.createActivity(owner, ruleId, event, {
      completedAt: new Date(),
      ...activity,
    });
  }

  private async createActivity(
    owner: CommentOwner,
    ruleId: string,
    event: InstagramCommentEvent,
    activity: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.botActivitiesService.create({
        botType: ReplyBotType.COMMENT_TO_DM,
        brandId: owner.brandId,
        organizationId: owner.organizationId,
        replyBotConfigId: ruleId,
        triggerTweetAuthorId: event.fromId,
        triggerTweetAuthorUsername: event.fromUsername,
        triggerTweetId: event.commentId,
        triggerTweetText: event.text,
        userId: owner.userId,
        ...activity,
      });
    } catch (error: unknown) {
      this.logActivityFailure(event, error);
    }
  }

  /**
   * The DM already went out (or was deliberately skipped); a failed audit row
   * must not undo that or fail the webhook.
   */
  private logActivityFailure(
    event: InstagramCommentEvent,
    error: unknown,
  ): void {
    this.logger.error(`${this.constructorName} activity record failed`, {
      commentId: event.commentId,
      error: error instanceof Error ? error.message : 'unknown',
    });
  }
}
