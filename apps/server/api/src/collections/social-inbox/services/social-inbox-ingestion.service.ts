import {
  type AccountIdentity,
  sameAccountWhere,
} from '@api/collections/credentials/utils/same-account.util';
import {
  OWNED_INBOX_POST_ORDER_BY,
  ownedPublicInboxPostFilter,
} from '@api/collections/posts/services/post-publication-capture.filters';
import type {
  SocialConversationDocument,
  SocialMessage,
  SocialMessageDocument,
} from '@api/collections/social-inbox/schemas/social-inbox.schema';
import { upsertComment } from '@api/collections/social-inbox/services/comments/upsert-comment';
import type { UpsertCommentInput } from '@api/collections/social-inbox/services/comments/upsert-comment.types';
import {
  isByOrganizationAccount,
  queueSocialCommentTrigger,
} from '@api/collections/social-inbox/services/ingestion/comment-trigger-ingestion';
import {
  accountFieldsFromCredential,
  ingestInboundSocialMessage,
  type SyncedItem,
  toXPostReplyItem,
} from '@api/collections/social-inbox/services/ingestion/inbound-message-ingestion';
import {
  ingestLinkedInInboxComments,
  ingestLinkedInInboxDms,
} from '@api/collections/social-inbox/services/ingestion/linkedin-inbox-ingestion';
import {
  extractProviderErrorMessage,
  isProviderForbidden,
  isProviderRateLimit,
} from '@api/collections/social-inbox/services/ingestion/provider-poll-errors.util';
import {
  boundLimit,
  X_DM_RECONNECT_REASON,
} from '@api/collections/social-inbox/services/social-inbox.helpers';
import type {
  CreatedSocialMessageRef,
  InboundSocialMessageInput,
  SocialInboxScope,
  XPostRepliesIngestInput,
  XPostRepliesIngestResult,
  XReplyTargetPost,
  YoutubeCommentIngestResult,
} from '@api/collections/social-inbox/services/social-inbox.types';
import { SocialInboxProviderError } from '@api/collections/social-inbox/services/social-inbox.types';
import {
  type ReceivingAccount,
  receivedOrOwnReply,
} from '@api/collections/social-inbox/services/social-inbox-brand-scope.util';
import { SocialInboxReadStateService } from '@api/collections/social-inbox/services/social-inbox-read-state.service';
import { SocialInboxRealtimeService } from '@api/collections/social-inbox/services/social-inbox-realtime.service';
import { ingestOwnedYoutubeComments } from '@api/collections/social-inbox/services/youtube-comment-ingestion';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { resolveOptionalProvider } from '@api/helpers/utils/module-ref/resolve-optional-provider.util';
import { scopedWhere } from '@api/index';
import { InstagramService } from '@api/services/integrations/instagram/services/instagram.service';
import { LinkedInService } from '@api/services/integrations/linkedin/services/linkedin.service';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import type { TwitterInboxTweet } from '@api/services/integrations/twitter/services/twitter-inbox.service';
import {
  isTwitterCreditsDepletedError,
  X_CREDITS_DEPLETED_ERROR,
} from '@api/services/integrations/twitter/utils/twitter-api-error.util';
import { YoutubeService } from '@api/services/integrations/youtube/services/youtube.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  Platform,
  SocialConversationType,
  SocialMessageDirection,
  SocialMessageOrigin,
  SocialMessageType,
  SocialMessageWorkflowTriggerStatus,
} from '@genfeedai/contracts';
import { resolveDirectMessageCapability } from '@genfeedai/helpers';
import { CredentialPlatform as PrismaCredentialPlatform } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

const X_DM_MAX_PAGES = 5;

export type ConnectedCredential = Awaited<
  ReturnType<SocialInboxIngestionService['findConnectedCredentials']>
>[number];

@Traced()
@Injectable()
export class SocialInboxIngestionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly youtubeService: YoutubeService,
    private readonly instagramService: InstagramService,
    private readonly twitterService: TwitterService,
    private readonly linkedInService: LinkedInService,
    private readonly realtimeService: SocialInboxRealtimeService,
    private readonly moduleRef: ModuleRef,
    private readonly readStateService: SocialInboxReadStateService,
    @Optional()
    private readonly logger?: LoggerService,
  ) {}

  private get workflowExecutionQueueService():
    | WorkflowExecutionQueueService
    | undefined {
    return resolveOptionalProvider(
      this.moduleRef,
      WorkflowExecutionQueueService,
    );
  }

  async ingestInboundMessage(
    input: InboundSocialMessageInput,
  ): Promise<SocialMessageDocument> {
    return ingestInboundSocialMessage(input, {
      hasWorkflowQueue: () => Boolean(this.workflowExecutionQueueService),
      isByOrganizationAccount: (inbound) =>
        isByOrganizationAccount(inbound, this.prisma),
      prisma: this.prisma,
      queueCommentTrigger: (inbound, message, conversation) =>
        this.queueCommentTrigger(inbound, message, conversation),
      realtime: this.realtimeService,
    });
  }

  async ingestYoutubeComments(
    scope: SocialInboxScope,
    options: { credentialId?: string; limit?: number } = {},
  ): Promise<YoutubeCommentIngestResult> {
    return ingestOwnedYoutubeComments(scope, options, {
      accountFields: (credential) =>
        accountFieldsFromCredential(credential, scope.userId),
      findConnectedCredentials: (inboxScope, credentialId) =>
        this.findConnectedCredentials(
          inboxScope,
          PrismaCredentialPlatform.YOUTUBE,
          credentialId,
        ),
      findExistingExternalIds: (
        organizationId,
        account,
        threadIds,
        commentIds,
      ) =>
        this.findExistingExternalIds(
          organizationId,
          account,
          Platform.YOUTUBE,
          threadIds,
          commentIds,
        ),
      findOwnedPosts: (organizationId, postFilter) =>
        this.prisma.post.findMany({
          orderBy: OWNED_INBOX_POST_ORDER_BY,
          take: 20,
          where: scopedWhere(organizationId, postFilter),
        }),
      ingestSyncedMessage: (input, knownMessage, knownConversation) =>
        this.ingestSyncedMessage(input, knownMessage, knownConversation),
      listVideoComments: (
        organizationId,
        brandId,
        videoId,
        limit,
        credentialId,
      ) =>
        this.youtubeService.listVideoComments(
          organizationId,
          brandId,
          videoId,
          limit,
          credentialId,
        ),
      warn: (message, context) => {
        this.logger?.warn(message, context);
      },
    });
  }

  async ingestInstagramComments(
    scope: SocialInboxScope,
    options: { credentialId?: string; limit?: number } = {},
  ): Promise<{ conversationsCreated: number; messagesCreated: number }> {
    const limit = boundLimit(options.limit ?? 25);
    const credentials = await this.findConnectedCredentials(
      scope,
      PrismaCredentialPlatform.INSTAGRAM,
      options.credentialId,
    );
    let messagesCreated = 0;
    let conversationsCreated = 0;

    for (const credential of credentials) {
      if (
        credential.grantedScopesCapturedAt &&
        !credential.grantedScopes?.includes('instagram_manage_comments')
      ) {
        this.logger?.warn(
          'Skipping Instagram comment sync: credential lacks instagram_manage_comments scope',
          { credentialId: credential.id, organizationId: scope.organizationId },
        );
        continue;
      }

      const posts = await this.prisma.post.findMany({
        orderBy: OWNED_INBOX_POST_ORDER_BY,
        take: 20,
        where: scopedWhere(
          scope.organizationId,
          ownedPublicInboxPostFilter(Platform.INSTAGRAM, credential),
        ),
      });

      let failedPosts = 0;
      let lastPostError: unknown;
      for (const post of posts) {
        let comments: Awaited<
          ReturnType<InstagramService['listMediaComments']>
        >;
        try {
          comments = await this.instagramService.listMediaComments(
            scope.organizationId,
            post.brandId,
            String(post.externalId),
            limit,
            credential.id,
          );
        } catch (error: unknown) {
          failedPosts++;
          lastPostError = error;
          this.logger?.warn(
            'Skipping Instagram post during comment sync after provider error',
            {
              credentialId: credential.id,
              error: extractProviderErrorMessage(error),
              externalId: post.externalId,
              organizationId: scope.organizationId,
              postId: post.id,
            },
          );
          continue;
        }

        if (comments.length === 0) {
          continue;
        }

        const existing = await this.findExistingExternalIds(
          scope.organizationId,
          { brandId: post.brandId, externalId: credential.externalId },
          Platform.INSTAGRAM,
          comments.map((comment) => comment.threadId),
          comments.map((comment) => comment.commentId),
        );

        for (const comment of comments) {
          const isNewConversation = !existing.conversationIds.has(
            comment.threadId,
          );
          const isNewMessage = !existing.messageIds.has(comment.commentId);

          await this.ingestSyncedMessage(
            {
              ...accountFieldsFromCredential(credential, scope.userId),
              body: comment.text,
              brandId: post.brandId,
              conversationType: SocialConversationType.COMMENT,
              createdAt: comment.createdAt,
              credentialId: credential.id,
              externalConversationId: comment.threadId,
              externalMessageId: comment.commentId,
              externalParentId: comment.commentId,
              externalThreadId: comment.threadId,
              organizationId: scope.organizationId,
              participantExternalId: comment.authorExternalId,
              participantHandle: comment.authorUsername,
              participantName: comment.authorUsername,
              platform: Platform.INSTAGRAM,
              postId: post.id,
              sourceContentId: String(post.externalId),
              sourceContentTitle: post.label ?? post.description.slice(0, 120),
              sourceContentType: 'media',
              sourceContentUrl: post.url ?? undefined,
            },
            existing.messagesByExternalId.get(comment.commentId),
            existing.conversationsByExternalId.get(comment.threadId),
          );

          if (isNewMessage) {
            messagesCreated++;
            existing.messageIds.add(comment.commentId);
          }
          if (isNewConversation) {
            conversationsCreated++;
            existing.conversationIds.add(comment.threadId);
          }
        }
      }

      if (posts.length > 0 && failedPosts === posts.length) {
        throw new SocialInboxProviderError(
          extractProviderErrorMessage(lastPostError),
          { cause: lastPostError, platform: Platform.INSTAGRAM },
        );
      }
    }

    return { conversationsCreated, messagesCreated };
  }

  /**
   * Poll Graph conversations into DM threads. Unlike comments there is no post
   * anchor: the conversation is keyed by the Graph conversation id, so the
   * inbox row carries a participant instead of source content.
   */
  async ingestInstagramDms(
    scope: SocialInboxScope,
    options: { credentialId?: string; limit?: number } = {},
  ): Promise<{ conversationsCreated: number; messagesCreated: number }> {
    const limit = boundLimit(options.limit ?? 25);
    const credentials = await this.findConnectedCredentials(
      scope,
      PrismaCredentialPlatform.INSTAGRAM,
      options.credentialId,
    );
    let messagesCreated = 0;
    let conversationsCreated = 0;

    for (const credential of credentials) {
      // The Graph conversations edge is reached through the brand's token, so
      // a credential with no brand has no path to poll.
      const brandId = credential.brandId;
      if (!brandId) {
        continue;
      }

      const threads = await this.instagramService.listConversations(
        scope.organizationId,
        brandId,
        limit,
        credential.id,
      );

      if (threads.length === 0) {
        continue;
      }

      const existing = await this.findExistingExternalIds(
        scope.organizationId,
        credential,
        Platform.INSTAGRAM,
        threads.map((thread) => thread.conversationId),
        threads.flatMap((thread) =>
          thread.messages.map((message) => message.messageId),
        ),
      );

      for (const thread of threads) {
        // Sync upstream read state for already-ingested Instagram DM threads:
        // if Meta reports unread_count === 0, clear any stale local unread badge
        // and its reply notifications.
        const existingConversation = existing.conversationsByExternalId.get(
          thread.conversationId,
        );
        if (
          thread.unreadCount === 0 &&
          existingConversation &&
          existingConversation.unreadCount > 0
        ) {
          await this.readStateService.markReadThrough(
            scope,
            existingConversation,
            existingConversation.inboundSequence,
          );
          await this.readStateService.clearReplyNotifications(
            scope,
            existingConversation.id,
          );
        }

        // The Graph messages edge returns reverse-chronological batches;
        // ingest oldest-first so the conversation preview lands on the
        // newest message.
        const orderedMessages = [...thread.messages].sort(
          (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
        );

        for (const message of orderedMessages) {
          const isNewConversation = !existing.conversationIds.has(
            thread.conversationId,
          );
          const isNewMessage = !existing.messageIds.has(message.messageId);

          await this.ingestSyncedMessage(
            {
              ...accountFieldsFromCredential(credential, scope.userId),
              body: message.text,
              brandId,
              conversationType: SocialConversationType.DM,
              createdAt: message.createdAt,
              credentialId: credential.id,
              externalConversationId: thread.conversationId,
              externalMessageId: message.messageId,
              externalThreadId: thread.conversationId,
              isReadOnPlatform: thread.unreadCount === 0,
              organizationId: scope.organizationId,
              participantExternalId:
                message.senderExternalId ?? thread.participantExternalId,
              participantHandle:
                message.senderUsername ?? thread.participantUsername,
              participantName: message.senderName ?? thread.participantName,
              platform: Platform.INSTAGRAM,
            },
            existing.messagesByExternalId.get(message.messageId),
            existing.conversationsByExternalId.get(thread.conversationId),
          );

          if (isNewMessage) {
            messagesCreated++;
            existing.messageIds.add(message.messageId);
          }
          if (isNewConversation) {
            conversationsCreated++;
            existing.conversationIds.add(thread.conversationId);
          }
        }
      }
    }

    return { conversationsCreated, messagesCreated };
  }

  /**
   * Mentions of the connected X account plus replies on the brand's published
   * posts. Both land as comment conversations so they show on the existing
   * Comments surface.
   */
  async ingestXComments(
    scope: SocialInboxScope,
    options: { credentialId?: string; limit?: number } = {},
  ): Promise<{ conversationsCreated: number; messagesCreated: number }> {
    const limit = boundLimit(options.limit ?? 25);
    const credentials = await this.findConnectedCredentials(
      scope,
      PrismaCredentialPlatform.TWITTER,
      options.credentialId,
    );
    const counts = { conversationsCreated: 0, messagesCreated: 0 };

    for (const credential of credentials) {
      const brandId = credential.brandId;
      if (!brandId) {
        continue;
      }

      const mentionCursor = await this.findLatestExternalMessageId({
        credential,
        messageType: SocialMessageType.COMMENT,
        organizationId: scope.organizationId,
        platform: Platform.TWITTER,
        postId: null,
      });
      const mentions = await this.pollProvider(
        Platform.TWITTER,
        mentionCursor,
        () =>
          this.twitterService.listMentions(
            scope.organizationId,
            brandId,
            { limit, sinceId: mentionCursor },
            credential.id,
          ),
      );

      await this.ingestBatch(
        mentions.map((mention) => ({
          input: {
            ...accountFieldsFromCredential(credential, scope.userId),
            body: mention.text,
            brandId,
            conversationType: SocialConversationType.COMMENT,
            createdAt: mention.createdAt,
            credentialId: credential.id,
            externalConversationId: mention.conversationId,
            externalMessageId: mention.tweetId,
            externalParentId: mention.tweetId,
            externalParentMessageId: mention.inReplyToId ?? undefined,
            externalThreadId: mention.conversationId,
            organizationId: scope.organizationId,
            participantAvatarUrl: mention.authorAvatarUrl,
            participantExternalId: mention.authorId,
            participantHandle: mention.authorUsername,
            participantName: mention.authorName ?? mention.authorUsername,
            platform: Platform.TWITTER,
            sourceContentId: mention.conversationId,
            sourceContentType: 'tweet',
            sourceContentUrl: mention.authorUsername
              ? `https://x.com/${mention.authorUsername}/status/${mention.tweetId}`
              : `https://x.com/i/status/${mention.tweetId}`,
          },
          messageId: mention.tweetId,
          threadId: mention.conversationId,
        })),
        scope.organizationId,
        Platform.TWITTER,
        counts,
      );

      const posts = await this.prisma.post.findMany({
        orderBy: OWNED_INBOX_POST_ORDER_BY,
        take: 20,
        where: scopedWhere(
          scope.organizationId,
          ownedPublicInboxPostFilter(Platform.TWITTER, credential),
        ),
      });

      for (const post of posts) {
        const replyCursor = await this.findLatestExternalMessageId({
          credential,
          messageType: SocialMessageType.COMMENT,
          organizationId: scope.organizationId,
          platform: Platform.TWITTER,
          postId: post.id,
        });
        const replies = await this.pollProvider(
          Platform.TWITTER,
          replyCursor,
          () =>
            this.twitterService.listPostReplies(
              scope.organizationId,
              brandId,
              String(post.externalId),
              { limit, sinceId: replyCursor },
              credential.id,
            ),
        );

        await this.ingestXReplies(
          credential,
          scope,
          replies.map((reply) => ({ post, reply })),
          counts,
        );
      }
    }

    return counts;
  }

  /**
   * Store X replies the caller already fetched and matched to one of the
   * credential's own posts. No provider call happens here; the reply watch
   * reads them from the account's mentions timeline. Each reply is grouped
   * under its post's conversation, exactly like the per-post sync above.
   */
  async ingestXPostReplies(
    scope: SocialInboxScope,
    input: XPostRepliesIngestInput,
  ): Promise<XPostRepliesIngestResult> {
    const counts = { conversationsCreated: 0, messagesCreated: 0 };
    const createdMessages: CreatedSocialMessageRef[] = [];
    const [credential] = await this.findConnectedCredentials(
      scope,
      PrismaCredentialPlatform.TWITTER,
      input.credentialId,
    );
    if (!credential?.brandId || input.replies.length === 0) {
      return { ...counts, createdMessages };
    }

    await this.ingestBatch(
      input.replies.flatMap(({ post, reply }) =>
        post.brandId === credential.brandId && post.externalId
          ? [
              toXPostReplyItem(credential, scope, post, {
                ...reply,
                conversationId: String(post.externalId),
              }),
            ]
          : [],
      ),
      scope.organizationId,
      Platform.TWITTER,
      counts,
      createdMessages,
    );

    return { ...counts, createdMessages };
  }

  /**
   * Stores one read of replies: received ones first, so that the brand's own
   * find the thread and the comment they answer.
   */
  async ingestXReplies(
    credential: ConnectedCredential,
    scope: SocialInboxScope,
    replies: ReadonlyArray<{
      post: XReplyTargetPost;
      reply: TwitterInboxTweet;
    }>,
    counts: { conversationsCreated: number; messagesCreated: number },
    isBackfill = false,
  ): Promise<void> {
    await this.ingestBatch(
      replies
        .filter(({ reply }) => !reply.isOwn)
        .map(({ post, reply }) => {
          const item = toXPostReplyItem(credential, scope, post, reply);
          return { ...item, input: { ...item.input, isBackfill } };
        }),
      scope.organizationId,
      Platform.TWITTER,
      counts,
    );
    for (const { reply } of replies) {
      if (!reply.isOwn) continue;
      await this.storeOwnReply(credential, scope.organizationId, {
        body: reply.text,
        conversationExternalId: reply.conversationId,
        externalMessageId: reply.tweetId,
        externalParentMessageId: reply.inReplyToId,
        platform: Platform.TWITTER,
        publishedAt: reply.createdAt,
        sender: {
          avatarUrl: reply.authorAvatarUrl,
          externalId: reply.authorId,
          handle: reply.authorUsername,
          name: reply.authorName,
        },
        sourceUrl: `https://x.com/${reply.authorUsername ?? 'i'}/status/${reply.tweetId}`,
      });
    }
  }

  /**
   * A reply the brand wrote on the platform itself. When Genfeed sent it, the
   * stored one is the same comment and nothing is added.
   */
  async storeOwnReply(
    credential: Pick<ConnectedCredential, 'brandId' | 'id'>,
    organizationId: string,
    reply: Omit<
      UpsertCommentInput,
      'brandId' | 'credentialId' | 'direction' | 'organizationId' | 'origin'
    >,
  ): Promise<void> {
    if (!credential.brandId) return;
    await upsertComment(this.prisma, {
      ...reply,
      brandId: credential.brandId,
      credentialId: credential.id,
      direction: SocialMessageDirection.OUTBOUND,
      organizationId,
      origin: SocialMessageOrigin.NATIVE,
    });
  }

  async ingestXDms(
    scope: SocialInboxScope,
    options: { credentialId?: string; limit?: number } = {},
  ): Promise<{ conversationsCreated: number; messagesCreated: number }> {
    const limit = boundLimit(options.limit ?? 25);
    const credentials = await this.findConnectedCredentials(
      scope,
      PrismaCredentialPlatform.TWITTER,
      options.credentialId,
    );
    const counts = { conversationsCreated: 0, messagesCreated: 0 };
    const missingPermissionCredentialIds: string[] = [];

    for (const credential of credentials) {
      const brandId = credential.brandId;
      if (!brandId) {
        continue;
      }

      // A grant captured without dm.read cannot read DMs; calling X would
      // only earn a 403. Skip it and fail the sync with a typed reason below.
      if (
        resolveDirectMessageCapability({
          grantedScopes: credential.grantedScopes,
          grantedScopesCapturedAt: credential.grantedScopesCapturedAt,
          platform: Platform.TWITTER,
        }) === 'reconnect'
      ) {
        missingPermissionCredentialIds.push(credential.id);
        continue;
      }

      // X dm_events paginate with the provider next_token, not a stored
      // message id. Walk newest-first until a page adds nothing new.
      let paginationToken: string | undefined;
      for (let page = 0; page < X_DM_MAX_PAGES; page++) {
        let listing: Awaited<ReturnType<TwitterService['listDirectMessages']>>;
        try {
          listing = await this.pollProvider(
            Platform.TWITTER,
            paginationToken,
            () =>
              this.twitterService.listDirectMessages(
                scope.organizationId,
                brandId,
                {
                  limit,
                  ...(paginationToken ? { paginationToken } : {}),
                },
                credential.id,
              ),
          );
        } catch (error: unknown) {
          // A grant from before scope capture is only found out here.
          if (
            error instanceof SocialInboxProviderError &&
            isProviderForbidden(error.cause)
          ) {
            missingPermissionCredentialIds.push(credential.id);
            break;
          }
          throw error;
        }
        const createdBefore = counts.messagesCreated;

        for (const thread of listing.threads) {
          const orderedMessages = [...thread.messages].sort(
            (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
          );

          await this.ingestBatch(
            orderedMessages.map((message) => ({
              input: {
                ...accountFieldsFromCredential(credential, scope.userId),
                body: message.text,
                brandId,
                conversationType: SocialConversationType.DM,
                createdAt: message.createdAt,
                credentialId: credential.id,
                externalConversationId: thread.conversationId,
                externalMessageId: message.messageId,
                externalThreadId: thread.conversationId,
                organizationId: scope.organizationId,
                participantExternalId:
                  message.senderId ?? thread.participantExternalId,
                participantHandle:
                  message.senderUsername ?? thread.participantUsername,
                participantName: message.senderName ?? thread.participantName,
                platform: Platform.TWITTER,
              },
              messageId: message.messageId,
              threadId: thread.conversationId,
            })),
            scope.organizationId,
            Platform.TWITTER,
            counts,
          );
        }

        paginationToken = listing.nextToken;
        if (!paginationToken || counts.messagesCreated === createdBefore) {
          break;
        }
      }
    }

    // Accounts that could be read were ingested above; the sync still fails
    // so the inbox shows why the others stayed empty instead of looking idle.
    if (missingPermissionCredentialIds.length > 0) {
      throw new SocialInboxProviderError(X_DM_RECONNECT_REASON, {
        credentialIds: missingPermissionCredentialIds,
        platform: Platform.TWITTER,
        reason: 'missing_permission',
      });
    }

    return counts;
  }

  async ingestLinkedInComments(
    scope: SocialInboxScope,
    options: { credentialId?: string; limit?: number } = {},
  ): Promise<{ conversationsCreated: number; messagesCreated: number }> {
    return ingestLinkedInInboxComments(scope, options, this.linkedInPorts());
  }

  /** LinkedIn DMs require mailbox scope; `w_member_social` does not permit them. */
  async ingestLinkedInDms(
    scope: SocialInboxScope,
    options: { credentialId?: string } = {},
  ): Promise<{ conversationsCreated: number; messagesCreated: number }> {
    return ingestLinkedInInboxDms(scope, options, this.linkedInPorts());
  }

  private linkedInPorts() {
    return {
      countReceivedMessages: (query: {
        organizationId: string;
        platform: string;
        postId: string;
      }) => this.countReceivedMessages(query),
      findConnectedCredentials: (
        inboxScope: SocialInboxScope,
        platform: PrismaCredentialPlatform,
        credentialId?: string,
      ) => this.findConnectedCredentials(inboxScope, platform, credentialId),
      ingestBatch: (
        items: SyncedItem[],
        organizationId: string,
        platform: string,
        counts: { conversationsCreated: number; messagesCreated: number },
      ) => this.ingestBatch(items, organizationId, platform, counts),
      linkedInPlatform: PrismaCredentialPlatform.LINKEDIN,
      linkedInService: this.linkedInService,
      pollProvider: <T>(
        platform: string,
        cursor: string | undefined,
        list: () => Promise<T>,
      ) => this.pollProvider(platform, cursor, list),
      prisma: this.prisma,
      warn: (message: string, context: Record<string, unknown>) => {
        this.logger?.warn(message, context);
      },
    };
  }

  /**
   * Batched dedup lookup for one sync batch: one findMany per entity keyed by
   * the external ids, replacing the per-item findFirst pair. Org scoping
   * ({ organizationId, isDeleted: false }) is preserved. Returns the rows that
   * already exist keyed by external id so the caller can both count net-new
   * ingests and skip the per-item lookups for known items entirely. Comments
   * the brand only observed, and threads outside the inbox, count as new.
   */
  async findExistingExternalIds(
    organizationId: string,
    account: ReceivingAccount,
    platform: string,
    threadIds: string[],
    commentIds: string[],
  ): Promise<{
    conversationIds: Set<string>;
    conversationsByExternalId: Map<string, SocialConversationDocument>;
    messageIds: Set<string>;
    messagesByExternalId: Map<string, SocialMessageDocument>;
  }> {
    const uniqueThreadIds = [...new Set(threadIds)];
    const uniqueCommentIds = [...new Set(commentIds)];

    const [conversations, messages] = await Promise.all([
      uniqueThreadIds.length
        ? this.prisma.socialConversation.findMany({
            where: scopedWhere(organizationId, {
              externalConversationId: { in: uniqueThreadIds },
              isInboxVisible: true,
              platform,
            }),
          })
        : Promise.resolve([]),
      uniqueCommentIds.length
        ? this.prisma.socialMessage.findMany({
            // The last row wins below: the brand's own reply, "outbound".
            orderBy: { direction: 'asc' },
            where: scopedWhere(organizationId, {
              ...receivedOrOwnReply(account),
              externalMessageId: { in: uniqueCommentIds },
              platform,
            }),
          })
        : Promise.resolve([]),
    ]);

    const conversationsByExternalId = new Map<
      string,
      SocialConversationDocument
    >(
      conversations
        .filter((row) => Boolean(row.externalConversationId))
        .map((row) => [String(row.externalConversationId), row]),
    );
    const messagesByExternalId = new Map<string, SocialMessageDocument>(
      messages
        .filter((row) => Boolean(row.externalMessageId))
        .map((row) => [String(row.externalMessageId), row]),
    );

    return {
      conversationIds: new Set(conversationsByExternalId.keys()),
      conversationsByExternalId,
      messageIds: new Set(messagesByExternalId.keys()),
      messagesByExternalId,
    };
  }

  /**
   * Ingest one synced item: already-known messages skip the per-item
   * findOrCreateConversation + findFirst pair (the batched dedup already
   * proved they exist) but still run the workflow trigger claim, which is a
   * deliberate retry path for triggers that previously failed to enqueue.
   */
  async ingestSyncedMessage(
    input: InboundSocialMessageInput,
    knownMessage: SocialMessageDocument | undefined,
    knownConversation: SocialConversationDocument | undefined,
  ): Promise<Pick<SocialMessageDocument, 'conversationId' | 'direction'>> {
    if (knownMessage?.direction === SocialMessageDirection.OUTBOUND) {
      return knownMessage;
    }
    if (knownMessage && input.isBackfill) return knownMessage;
    if (knownMessage && knownConversation) {
      // A queued trigger is settled; anything else is tried again.
      if (
        knownMessage.workflowTriggerStatus !==
          SocialMessageWorkflowTriggerStatus.QUEUED &&
        !(await isByOrganizationAccount(input, this.prisma))
      ) {
        await this.queueCommentTrigger(input, knownMessage, knownConversation);
      }
      return knownMessage;
    }

    return this.ingestInboundMessage(input);
  }

  private async ingestBatch(
    items: SyncedItem[],
    organizationId: string,
    platform: string,
    counts: { conversationsCreated: number; messagesCreated: number },
    createdMessages?: CreatedSocialMessageRef[],
  ): Promise<void> {
    if (items.length === 0) {
      return;
    }

    // One batch is one account's items.
    const { accountExternalId, brandId } = items[0].input;
    const existing = await this.findExistingExternalIds(
      organizationId,
      { brandId, externalId: accountExternalId },
      platform,
      items.map((item) => item.threadId),
      items.map((item) => item.messageId),
    );

    // Oldest first. X lists the newest first and the next sync reads on from the
    // newest stored message, so a failure halfway would lose the older ones.
    const ordered = [...items].sort(
      (left, right) =>
        (left.input.createdAt?.getTime() ?? 0) -
        (right.input.createdAt?.getTime() ?? 0),
    );
    for (const item of ordered) {
      const isNewConversation = !existing.conversationIds.has(item.threadId);

      const { conversationId, direction } = await this.ingestSyncedMessage(
        item.input,
        existing.messagesByExternalId.get(item.messageId),
        existing.conversationsByExternalId.get(item.threadId),
      );

      // The brand's own reply, recognised only now, is not a new comment: a
      // sync that reads on until it finds one must not stop at it.
      if (direction === SocialMessageDirection.OUTBOUND) continue;
      if (!existing.messageIds.has(item.messageId)) {
        counts.messagesCreated++;
        existing.messageIds.add(item.messageId);
        createdMessages?.push({
          conversationId,
          externalMessageId: item.messageId,
        });
      }
      if (isNewConversation) {
        counts.conversationsCreated++;
        existing.conversationIds.add(item.threadId);
      }
    }
  }

  async pollProvider<T>(
    platform: string,
    cursor: string | undefined,
    list: () => Promise<T>,
  ): Promise<T> {
    try {
      return await list();
    } catch (error: unknown) {
      const isRateLimited = isProviderRateLimit(error);
      this.logger?.warn('Social inbox provider poll failed', {
        cursor,
        isRateLimited,
        platform,
      });
      const message =
        platform === Platform.TWITTER && isTwitterCreditsDepletedError(error)
          ? X_CREDITS_DEPLETED_ERROR
          : extractProviderErrorMessage(error);
      throw new SocialInboxProviderError(message, {
        cause: error,
        cursor,
        isRateLimited,
        platform,
      });
    }
  }

  private async findLatestExternalMessageId(query: {
    organizationId: string;
    platform: string;
    credential: AccountIdentity;
    messageType: string;
    postId?: string | null;
  }): Promise<string | undefined> {
    const latest = await this.prisma.socialMessage.findFirst({
      orderBy: { createdAt: 'desc' },
      select: { externalMessageId: true },
      where: scopedWhere(query.organizationId, {
        ...sameAccountWhere(query.credential),
        // A reply the brand wrote says nothing about how far the sync got.
        direction: SocialMessageDirection.INBOUND,
        messageType: query.messageType,
        platform: query.platform,
        ...(query.postId === undefined ? {} : { postId: query.postId }),
        // Mentions only: a comment read under a native post says nothing about
        // how far the mentions were read.
        ...(query.postId === null ? { sourcePostId: null } : {}),
        externalMessageId: { not: null },
      }),
    });

    return latest?.externalMessageId ?? undefined;
  }

  /** A reply the brand wrote says nothing about how far the sync got. */
  private async countReceivedMessages(query: {
    organizationId: string;
    platform: string;
    postId: string;
  }): Promise<number> {
    return this.prisma.socialMessage.count({
      where: scopedWhere(query.organizationId, {
        direction: SocialMessageDirection.INBOUND,
        platform: query.platform,
        postId: query.postId,
      }),
    });
  }

  async findConnectedCredentials(
    scope: SocialInboxScope,
    platform: PrismaCredentialPlatform,
    credentialId?: string,
  ) {
    return this.prisma.credential.findMany({
      where: scopedWhere(scope.organizationId, {
        ...(credentialId ? { id: credentialId } : {}),
        ...(scope.brandId && !credentialId ? { brandId: scope.brandId } : {}),
        isConnected: true,
        platform,
        // A Facebook login bound to no Page has no inbox to read.
        ...(platform === 'FACEBOOK' ? { externalId: { not: null } } : {}),
      }),
    });
  }

  private async queueCommentTrigger(
    input: InboundSocialMessageInput,
    message: SocialMessage,
    conversation: SocialConversationDocument,
  ): Promise<void> {
    return queueSocialCommentTrigger(input, message, conversation, {
      prisma: this.prisma,
      queueService: this.workflowExecutionQueueService,
    });
  }
}
