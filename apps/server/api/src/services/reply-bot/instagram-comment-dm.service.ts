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
import { RateLimitService } from '@api/services/reply-bot/rate-limit.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  BotActivitySkipReason,
  BotActivityStatus,
  ReplyBotType,
} from '@genfeedai/contracts';
import { CredentialPlatform as PrismaCredentialPlatform } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const MAX_ACCOUNT_OWNERS = 20;

interface CommentOwner {
  brandId: string;
  id: string;
  organizationId: string;
  userId: string;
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

    const message = renderDmTemplate(rule.dmConfig?.template ?? '', {
      link: rule.dmConfig?.ctaLink,
      username: event.fromUsername,
    });

    // Reserve the slot now, not after the send: a check that only reads lets
    // two concurrent deliveries both take the last one.
    const rateLimit = await this.rateLimitService.reserveCapacity(
      rule.id,
      owner.organizationId,
    );
    if (!rateLimit.allowed) {
      await this.recordActivity(owner, rule, event, {
        errorMessage: rateLimit.reason,
        skipReason: BotActivitySkipReason.RATE_LIMITED,
        status: BotActivityStatus.SKIPPED,
      });
      return 0;
    }

    // Any exit before the DM is out hands both reserved slots back.
    const commentKey = `comment:${event.commentId}`;
    const commenterKey = `commenter:${event.mediaId}:${event.fromId}`;
    const person = { handle: event.fromUsername, id: event.fromId };
    let cooldownReservedAt: string | undefined;
    let delivered = false;
    try {
      const cooldown = await this.rateLimitService.reserveCooldown(
        rule.id,
        owner.organizationId,
        person,
      );
      if (!cooldown.allowed) {
        // Nothing is claimed, so a later comment still gets the DM. A comment
        // the claims below would have turned away keeps that outcome.
        if (await this.isClaimed(owner, commentKey)) {
          return 0;
        }
        const isAnswered = await this.isClaimed(owner, commenterKey);
        await this.recordActivity(owner, rule, event, {
          ...(isAnswered ? {} : { errorMessage: cooldown.reason }),
          skipReason: isAnswered
            ? BotActivitySkipReason.ALREADY_PROCESSED
            : BotActivitySkipReason.RATE_LIMITED,
          status: BotActivityStatus.SKIPPED,
        });
        return 0;
      }
      cooldownReservedAt = cooldown.reservedAt;

      // Two claims, both atomic: the comment (a replayed delivery) and the
      // commenter on this post (one DM per person, however many times they comment).
      const claimedComment = await this.processedTweetsService.tryClaim(
        commentKey,
        owner.organizationId,
        ReplyBotType.COMMENT_TO_DM,
        rule.id,
      );
      if (!claimedComment) {
        return 0;
      }

      const claimedCommenter = await this.processedTweetsService.tryClaim(
        commenterKey,
        owner.organizationId,
        ReplyBotType.COMMENT_TO_DM,
        rule.id,
      );
      if (!claimedCommenter) {
        await this.recordActivity(owner, rule, event, {
          skipReason: BotActivitySkipReason.ALREADY_PROCESSED,
          status: BotActivityStatus.SKIPPED,
        });
        return 0;
      }

      try {
        await assertSenderPublishesBrand(this.prisma, {
          actorUserId: rule.userId,
          brandId: owner.brandId,
          organizationId: owner.organizationId,
        });
        await this.instagramService.sendPrivateReply(
          owner.organizationId,
          owner.brandId,
          event.commentId,
          message,
          owner.id,
        );
      } catch (error: unknown) {
        // The claim is kept on purpose: a failed send is not retried, so a
        // webhook redelivery cannot turn one comment into several attempts.
        await this.recordActivity(owner, rule, event, {
          dmText: message,
          errorMessage: error instanceof Error ? error.message : 'unknown',
          status: BotActivityStatus.FAILED,
        });
        return 0;
      }

      delivered = true;
      await this.recordActivity(owner, rule, event, {
        dmSent: true,
        dmText: message,
        status: BotActivityStatus.COMPLETED,
      });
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
      return 1;
    } finally {
      if (!delivered) {
        this.rateLimitService.releaseCapacity(rule.id);
        await this.rateLimitService.releaseCooldown(
          rule.id,
          owner.organizationId,
          person,
          cooldownReservedAt,
        );
      }
    }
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

  private async recordActivity(
    owner: CommentOwner,
    rule: ReplyBotConfigDocument,
    event: InstagramCommentEvent,
    outcome: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.botActivitiesService.create({
        botType: ReplyBotType.COMMENT_TO_DM,
        brandId: owner.brandId,
        completedAt: new Date(),
        organizationId: owner.organizationId,
        replyBotConfigId: rule.id,
        triggerTweetAuthorId: event.fromId,
        triggerTweetAuthorUsername: event.fromUsername,
        triggerTweetId: event.commentId,
        triggerTweetText: event.text,
        userId: owner.userId,
        ...outcome,
      });
    } catch (error: unknown) {
      // The DM already went out (or was deliberately skipped); a failed audit
      // row must not undo that or fail the webhook.
      this.logger.error(`${this.constructorName} activity record failed`, {
        commentId: event.commentId,
        error: error instanceof Error ? error.message : 'unknown',
      });
    }
  }
}
