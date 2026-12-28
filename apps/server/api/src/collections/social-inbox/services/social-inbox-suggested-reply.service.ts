import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import type { SocialInboxScope } from '@api/collections/social-inbox/services/social-inbox.types';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  CONVERSATION_MESSAGE_MAX_CHARS,
  ReplyGenerationService,
} from '@api/services/reply-bot/reply-generation.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ReplyLength,
  ReplyTone,
  SocialConversationType,
  SocialMessageDirection,
} from '@genfeedai/contracts';
import type { SocialSuggestedReply } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

@Traced()
@Injectable()
export class SocialInboxSuggestedReplyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly replyGenerationService: ReplyGenerationService,
  ) {}

  async suggestReply(
    scope: SocialInboxScope,
    conversationId: string,
  ): Promise<SocialSuggestedReply> {
    if (!scope.userId)
      throw new UnauthorizedException('User context is required');
    const { organizationId } = scope;
    const conversation = await this.prisma.socialConversation.findFirst({
      where: { id: conversationId, organizationId, isDeleted: false },
      select: {
        brandId: true,
        conversationType: true,
        participantHandle: true,
        participantName: true,
        platform: true,
        sourceContentTitle: true,
      },
    });
    if (!conversation)
      throw new NotFoundException('Conversation', conversationId);
    assertPlatformAvailable(conversation.platform);
    const messages = await this.prisma.socialMessage.findMany({
      where: {
        conversationId,
        organizationId,
        brandId: conversation.brandId,
        isDeleted: false,
        isInboxVisible: true,
        status: { notIn: ['draft', 'rejected', 'failed'] },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 20,
    });
    const inbound = messages.find(
      (message) => message.direction === SocialMessageDirection.INBOUND,
    );
    if (!inbound)
      throw new BadRequestException(
        'This conversation has no message to reply to',
      );
    const draft = await this.replyGenerationService.generateReply({
      brandId: conversation.brandId ?? undefined,
      organizationId,
      userId: scope.userId,
      platform: conversation.platform,
      conversationType:
        conversation.conversationType === SocialConversationType.DM
          ? SocialConversationType.DM
          : SocialConversationType.COMMENT,
      context: [
        conversation.sourceContentTitle?.slice(
          0,
          CONVERSATION_MESSAGE_MAX_CHARS,
        ),
        ...[...messages]
          .reverse()
          .map(
            (message) =>
              `${message.direction}: ${message.body.slice(0, CONVERSATION_MESSAGE_MAX_CHARS)}`,
          ),
      ]
        .filter(Boolean)
        .join('\n'),
      tweetContent: inbound.body.slice(0, CONVERSATION_MESSAGE_MAX_CHARS),
      tweetAuthor:
        inbound.senderName ??
        inbound.senderHandle ??
        conversation.participantName ??
        conversation.participantHandle ??
        '',
      length: ReplyLength.MEDIUM,
      tone: ReplyTone.FRIENDLY,
    });
    return {
      draft: draft.text,
      id: conversationId,
      ...(draft.notice ? { notice: draft.notice } : {}),
    };
  }
}
