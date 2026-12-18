import type { SocialConversationDocument } from '@api/collections/social-inbox/schemas/social-inbox.schema';
import type { OutboundPublishResult } from '@api/collections/social-inbox/services/social-inbox.types';
import { scopedWhere } from '@api/index';
import { FacebookService } from '@api/services/integrations/facebook/services/facebook.service';
import { InstagramService } from '@api/services/integrations/instagram/services/instagram.service';
import { LinkedInService } from '@api/services/integrations/linkedin/services/linkedin.service';
import { ThreadsReplyService } from '@api/services/integrations/threads/services/threads-reply.service';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { mapTwitterApiError } from '@api/services/integrations/twitter/utils/twitter-api-error.util';
import { YoutubeService } from '@api/services/integrations/youtube/services/youtube.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { Platform } from '@genfeedai/contracts';
import { cleanYouTubeLinksInText } from '@helpers/utm/youtube-url.helper';
import { Traced } from '@libs/tracing/traced';
import {
  BadGatewayException,
  BadRequestException,
  Injectable,
} from '@nestjs/common';

/**
 * Posts a reply through the provider that owns the conversation. The
 * outbound workflow decides whether to send and records the result; this is
 * only the provider call, so each provider's rules live in one place.
 */
@Traced()
@Injectable()
export class SocialInboxReplySenderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly youtubeService: YoutubeService,
    private readonly instagramService: InstagramService,
    private readonly facebookService: FacebookService,
    private readonly threadsReplyService: ThreadsReplyService,
    private readonly twitterService: TwitterService,
    private readonly linkedInService: LinkedInService,
  ) {}

  async send(
    conversation: SocialConversationDocument,
    replyText: string,
  ): Promise<OutboundPublishResult> {
    if (!conversation.brandId) {
      throw new BadRequestException('A brand is required to publish replies');
    }
    const text = cleanYouTubeLinksInText(replyText);

    if (conversation.platform === Platform.YOUTUBE) {
      const parentCommentId = conversation.externalParentId;
      if (!parentCommentId) {
        throw new BadRequestException(
          'YouTube reply requires a parent comment id',
        );
      }

      const result = await this.youtubeService.postCommentReply(
        conversation.organizationId,
        conversation.brandId,
        parentCommentId,
        text,
        conversation.credentialId ?? undefined,
      );

      return {
        messageId: result.commentId,
        ...(conversation.sourceContentUrl
          ? { url: conversation.sourceContentUrl }
          : {}),
      };
    }

    if (
      conversation.platform === Platform.FACEBOOK ||
      conversation.platform === Platform.INSTAGRAM
    ) {
      const isFacebook = conversation.platform === Platform.FACEBOOK;
      const parentCommentId =
        conversation.externalParentId ?? conversation.externalConversationId;
      if (!parentCommentId) {
        throw new BadRequestException(
          `${isFacebook ? 'Facebook' : 'Instagram'} reply requires a comment id`,
        );
      }

      // Both answer a comment with a comment on it, posted as the connected
      // Page or professional account.
      const reply = isFacebook
        ? this.facebookService.postComment.bind(this.facebookService)
        : this.instagramService.replyToComment.bind(this.instagramService);
      const result = await reply(
        conversation.organizationId,
        conversation.brandId,
        parentCommentId,
        text,
        conversation.credentialId ?? undefined,
      );

      return {
        messageId: result.commentId,
        ...(conversation.sourceContentUrl
          ? { url: conversation.sourceContentUrl }
          : {}),
      };
    }

    if (conversation.platform === Platform.THREADS) {
      const replyToId =
        conversation.externalParentId ?? conversation.externalConversationId;
      if (!replyToId) {
        throw new BadRequestException('Threads reply requires a reply id');
      }

      const result = await this.threadsReplyService.replyTo(
        conversation.organizationId,
        conversation.brandId,
        replyToId,
        text,
        conversation.credentialId ?? undefined,
      );

      return { messageId: result.replyId, inReplyToId: replyToId };
    }

    if (conversation.platform === Platform.TWITTER) {
      return this.postTwitterReply(conversation, conversation.brandId, text);
    }

    if (conversation.platform === Platform.LINKEDIN) {
      const commentUrn = conversation.externalParentId;
      // Threads synced before replies shipped hold a bare comment id, which
      // LinkedIn cannot answer: the next sync opens a thread that can.
      if (!commentUrn?.startsWith('urn:li:comment:')) {
        throw new BadRequestException(
          'LinkedIn reply requires the full comment URN: sync the inbox again',
        );
      }

      const result = await this.linkedInService.replyToComment(
        conversation.organizationId,
        conversation.brandId,
        commentUrn,
        text,
        conversation.credentialId ?? undefined,
      );

      return {
        messageId: result.commentId,
        ...(conversation.sourceContentUrl
          ? { url: conversation.sourceContentUrl }
          : {}),
      };
    }

    throw new BadRequestException(
      `${conversation.platform} replies are not supported`,
    );
  }

  /**
   * Reply on X to the latest inbound tweet in the thread, falling back to the
   * tweet that opened the conversation. Posts through `TwitterService.postTweet`
   * (the same call the author reply loop uses), which resolves the
   * conversation's X credential and refreshes its OAuth token.
   */
  private async postTwitterReply(
    conversation: SocialConversationDocument,
    brandId: string,
    text: string,
  ): Promise<OutboundPublishResult> {
    const latestInbound = await this.prisma.socialMessage.findFirst({
      orderBy: { createdAt: 'desc' },
      select: { externalMessageId: true },
      where: scopedWhere(conversation.organizationId, {
        conversationId: conversation.id,
        direction: 'inbound',
        externalMessageId: { not: null },
      }),
    });
    const inReplyToId =
      latestInbound?.externalMessageId ?? conversation.externalParentId;
    if (!inReplyToId) {
      throw new BadRequestException('X reply requires a tweet id');
    }

    let tweetId: string | undefined;
    try {
      tweetId = await this.twitterService.postTweet(
        conversation.organizationId,
        brandId,
        text,
        inReplyToId,
        {},
        conversation.credentialId ?? undefined,
      );
    } catch (error: unknown) {
      throw new BadGatewayException(mapTwitterApiError(error));
    }

    if (!tweetId) {
      throw new BadGatewayException('X did not return the posted reply id');
    }

    return {
      inReplyToId,
      messageId: tweetId,
      url: conversation.accountHandle
        ? this.twitterService.buildTweetUrl(tweetId, conversation.accountHandle)
        : `https://x.com/i/status/${tweetId}`,
    };
  }
}
