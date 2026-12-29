import {
  assertPlatformAvailable,
  hiddenYoutubeWhere,
} from '@api/action-origin/youtube-app-only.policy';
import {
  findSameAccountWhere,
  resolveCurrentCredentialId,
} from '@api/collections/credentials/utils/same-account.util';
import type { SocialConversationDocument } from '@api/collections/social-inbox/schemas/social-inbox.schema';
import { withEffectiveAvailability } from '@api/collections/social-inbox/services/social-inbox.helpers';
import type { SocialInboxScope } from '@api/collections/social-inbox/services/social-inbox.types';
import { SocialInboxQueryService } from '@api/collections/social-inbox/services/social-inbox-query.service';
import { SocialInboxRealtimeService } from '@api/collections/social-inbox/services/social-inbox-realtime.service';
import { InstagramService } from '@api/services/integrations/instagram/services/instagram.service';
import { SocialReplyNotificationService } from '@api/services/notifications/social-reply-notifications/social-reply-notification.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { Platform, SocialConversationType } from '@genfeedai/contracts';
import type { SocialInboxUnreadCount } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';

const MARK_ALL_READ_BATCH_SIZE = 500;
const MAX_READ_RECEIPT_ATTEMPTS = 3;

export interface MarkAllConversationsReadFilter {
  allBrands?: boolean;
  brandId?: string;
  conversationType?: string;
  credentialId?: string;
  platform?: string;
}

/**
 * Read receipts for the social inbox. Keeps a conversation's unread counter
 * and the organization's `social.reply` bell items in step.
 */
@Traced()
@Injectable()
export class SocialInboxReadStateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queryService: SocialInboxQueryService,
    private readonly realtimeService: SocialInboxRealtimeService,
    private readonly socialReplyNotifications: SocialReplyNotificationService,
    private readonly logger: LoggerService,
    @Optional()
    private readonly instagramService?: InstagramService,
  ) {}

  /**
   * A member opened the thread: clear what their view showed, and clear
   * every member's reply notifications once every thread they cover is read.
   *
   * `seenInboundSequence` is the conversation's `inboundSequence` the client
   * rendered. Omitting it reads the thread as of this request.
   */
  async markConversationRead(
    scope: SocialInboxScope,
    conversationId: string,
    seenInboundSequence?: number,
  ): Promise<SocialConversationDocument> {
    const conversation = await this.queryService.getConversation(
      scope,
      conversationId,
    );

    const updated = await this.markReadThrough(
      scope,
      conversation,
      seenInboundSequence ?? conversation.inboundSequence,
    );

    await this.clearReplyNotifications(scope, conversation.id);
    if (conversation.unreadCount > 0 && updated.unreadCount === 0) {
      await this.syncPlatformReadState(scope, updated);
    }

    return withEffectiveAvailability(updated);
  }

  /**
   * Bulk-marks every unread conversation matching the optional filter scope as
   * read, clears matching bell notifications, and returns the updated unread
   * count for the scope.
   */
  async markAllConversationsRead(
    scope: SocialInboxScope,
    filter: MarkAllConversationsReadFilter = {},
  ): Promise<SocialInboxUnreadCount> {
    const brandId = filter.allBrands
      ? undefined
      : (filter.brandId ?? scope.brandId);
    assertPlatformAvailable(filter.platform);
    const unreadFilter = {
      ...(brandId ? { OR: [{ brandId }, { brandId: null }] } : {}),
      ...(filter.platform
        ? { platform: filter.platform }
        : hiddenYoutubeWhere('youtube')),
      ...(filter.conversationType
        ? { conversationType: filter.conversationType }
        : {}),
      ...(filter.credentialId
        ? await findSameAccountWhere(
            this.prisma,
            scope.organizationId,
            filter.credentialId,
          )
        : {}),
      unreadCount: { gt: 0 },
    };

    // Walk by id so every unread thread is visited exactly once, however many
    // there are and whatever arrives meanwhile.
    let lastClearedId: string | undefined;
    // One conversation of each brand: people hear about the brands they see.
    const clearedByBrand = new Map<string | null, { id: string }>();
    while (true) {
      const unreadConversations = await this.prisma.socialConversation.findMany(
        {
          select: {
            brandId: true,
            conversationType: true,
            credentialId: true,
            id: true,
            participantExternalId: true,
            platform: true,
          },
          orderBy: { id: 'asc' },
          take: MARK_ALL_READ_BATCH_SIZE,
          where: scopedWhere(scope.organizationId, {
            ...unreadFilter,
            ...(lastClearedId ? { id: { gt: lastClearedId } } : {}),
          }),
        },
      );

      if (unreadConversations.length === 0) {
        break;
      }

      const ids = unreadConversations.map((row) => row.id);
      lastClearedId = ids[ids.length - 1];
      for (const row of unreadConversations) {
        clearedByBrand.set(row.brandId, row);
      }
      await this.prisma.socialConversation.updateMany({
        data: { unreadCount: 0 },
        where: scopedWhere(scope.organizationId, {
          id: { in: ids },
          unreadCount: { gt: 0 },
        }),
      });

      await Promise.allSettled(
        unreadConversations.map(async (row) => {
          await this.clearReplyNotifications(scope, row.id);
          await this.syncPlatformReadState(scope, row);
        }),
      );

      if (unreadConversations.length < MARK_ALL_READ_BATCH_SIZE) {
        break;
      }
    }

    await Promise.all(
      [...clearedByBrand].map(([brandId, { id }]) =>
        this.realtimeService.emit(
          { brandId, id, organizationId: scope.organizationId },
          'conversation-updated',
        ),
      ),
    );

    return this.queryService.countUnreadConversations(scope, {
      allBrands: filter.allBrands,
      brandId: filter.brandId,
    });
  }

  /**
   * Best-effort outbound read sync for platforms whose API supports it
   * (currently Instagram DMs via Meta's `mark_seen` sender action). Never
   * throws so a provider hiccup cannot break local read state.
   */
  private async syncPlatformReadState(
    scope: SocialInboxScope,
    conversation: Pick<
      SocialConversationDocument,
      | 'brandId'
      | 'conversationType'
      | 'credentialId'
      | 'id'
      | 'participantExternalId'
      | 'platform'
    >,
  ): Promise<void> {
    if (
      !this.instagramService ||
      conversation.platform !== Platform.INSTAGRAM ||
      conversation.conversationType !== SocialConversationType.DM ||
      !conversation.brandId ||
      !conversation.participantExternalId
    ) {
      return;
    }

    try {
      await this.instagramService.markDirectMessageSeen(
        scope.organizationId,
        conversation.brandId,
        conversation.participantExternalId,
        (await resolveCurrentCredentialId(
          this.prisma,
          scope.organizationId,
          conversation.credentialId,
        )) ?? undefined,
      );
    } catch (error: unknown) {
      this.logger.warn('Failed to propagate mark_seen to Instagram DM', {
        conversationId: conversation.id,
        error: error instanceof Error ? error.message : String(error),
        organizationId: scope.organizationId,
      });
    }
  }

  /**
   * Shared by mark-read and the resolve/archive path in
   * {@link SocialInboxActionService.updateConversation}: marks the thread
   * read through the view identified by `seenInboundSequence`.
   *
   * Every inbound message ingested after that view stays unread, so the
   * counter can only drop to `inboundSequence - seenInboundSequence`, and it
   * never rises. A stale receipt from another tab therefore cannot clear a
   * reply its view never displayed. The write is guarded by the
   * `inboundSequence` it was computed from and retried when an ingest moves
   * it in between.
   *
   * Returns the row's current state after any write, never the value
   * fetched before the attempt.
   */
  async markReadThrough(
    scope: SocialInboxScope,
    conversation: SocialConversationDocument,
    seenInboundSequence: number,
  ): Promise<SocialConversationDocument> {
    let current = conversation;
    for (let attempt = 0; attempt < MAX_READ_RECEIPT_ATTEMPTS; attempt += 1) {
      const seen = Math.min(
        Math.max(0, seenInboundSequence),
        current.inboundSequence,
      );
      const remainingUnread = Math.min(
        current.unreadCount,
        current.inboundSequence - seen,
      );
      if (remainingUnread >= current.unreadCount) {
        return current;
      }

      const cleared = await this.prisma.socialConversation.updateMany({
        data: { unreadCount: remainingUnread },
        where: scopedWhere(scope.organizationId, {
          id: current.id,
          inboundSequence: current.inboundSequence,
          unreadCount: { gt: remainingUnread },
        }),
      });
      current = await this.queryService.getConversation(scope, current.id);
      if (cleared.count > 0) {
        await this.realtimeService.emit(current, 'conversation-updated');
        return current;
      }
    }
    return current;
  }

  /**
   * Clear every member's reply notifications for a thread whose unread
   * counter was zeroed (read, replied to or resolved). Items covering other
   * still-unread threads stay unread.
   *
   * Never throws: every caller (postReply, sendDm, approveDraft, resolve,
   * archive, mark-read) has already committed the action this clears the
   * bell for. A broken query shape or any other failure here must not turn
   * an already-posted reply into a 500 — it would tell the caller to retry
   * an action that already happened. Failures are logged and reported to
   * Sentry so a real regression (like an invalid query shape) is still
   * visible; the query-shape spec on
   * `SocialReplyNotificationService.findUnreadInboxItemsCoveringConversation`
   * remains the CI guard against introducing one.
   */
  async clearReplyNotifications(
    scope: SocialInboxScope,
    conversationId: string,
  ): Promise<void> {
    try {
      await this.socialReplyNotifications.markConversationRepliesRead({
        conversationId,
        organizationId: scope.organizationId,
      });
    } catch (error: unknown) {
      this.logger.error('Failed to clear social reply notifications', error, {
        conversationId,
        organizationId: scope.organizationId,
      });
      Sentry.captureException(error, {
        extra: {
          conversationId,
          organizationId: scope.organizationId,
        },
      });
    }
  }
}
