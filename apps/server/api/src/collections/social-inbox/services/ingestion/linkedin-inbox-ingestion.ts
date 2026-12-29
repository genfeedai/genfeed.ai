import type { AccountIdentity } from '@api/collections/credentials/utils/same-account.util';
import {
  OWNED_INBOX_POST_ORDER_BY,
  ownedPublicInboxPostFilter,
} from '@api/collections/posts/services/post-publication-capture.filters';
import {
  accountFieldsFromCredential,
  type SyncedItem,
} from '@api/collections/social-inbox/services/ingestion/inbound-message-ingestion';
import { isProviderForbidden } from '@api/collections/social-inbox/services/ingestion/provider-poll-errors.util';
import {
  boundLimit,
  LINKEDIN_DM_NOT_IMPLEMENTED_REASON,
} from '@api/collections/social-inbox/services/social-inbox.helpers';
import {
  SocialInboxProviderError,
  type SocialInboxScope,
} from '@api/collections/social-inbox/services/social-inbox.types';
import { scopedWhere } from '@api/index';
import type { LinkedInService } from '@api/services/integrations/linkedin/services/linkedin.service';
import type { LinkedInInboxCommentPage } from '@api/services/integrations/linkedin/services/linkedin-inbox.types';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { Platform, SocialConversationType } from '@genfeedai/contracts';
import type {
  Post,
  CredentialPlatform as PrismaCredentialPlatform,
} from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

interface LinkedInInboxCredential extends AccountIdentity {
  externalHandle?: string | null;
  externalName?: string | null;
  grantedScopes?: string[] | null;
  grantedScopesCapturedAt?: Date | null;
  label?: string | null;
  userId?: string | null;
  username?: string | null;
}

interface LinkedInInboxIngestionPorts {
  countReceivedMessages: (query: {
    organizationId: string;
    platform: string;
    postId: string;
  }) => Promise<number>;
  findConnectedCredentials: (
    scope: SocialInboxScope,
    platform: PrismaCredentialPlatform,
    credentialId?: string,
  ) => Promise<LinkedInInboxCredential[]>;
  ingestBatch: (
    items: SyncedItem[],
    organizationId: string,
    platform: string,
    counts: { conversationsCreated: number; messagesCreated: number },
  ) => Promise<void>;
  linkedInPlatform: PrismaCredentialPlatform;
  linkedInService: Pick<
    LinkedInService,
    'listDirectMessages' | 'listPostComments'
  >;
  pollProvider: <T>(
    platform: string,
    cursor: string | undefined,
    list: () => Promise<T>,
  ) => Promise<T>;
  prisma: Pick<PrismaService, 'post'>;
  warn?: (message: string, context: Record<string, unknown>) => void;
}

interface CommentPageQuery {
  credential: LinkedInInboxCredential & { brandId: string };
  limit: number;
  post: Pick<
    Post,
    'brandId' | 'description' | 'externalId' | 'id' | 'label' | 'url'
  >;
  scope: SocialInboxScope;
  start: number;
}

/** One page, or null when this account may not read comments. */
async function readCommentPage(
  query: CommentPageQuery,
  ports: LinkedInInboxIngestionPorts,
): Promise<LinkedInInboxCommentPage | null> {
  const { credential, limit, post, scope, start } = query;
  try {
    return await ports.pollProvider(Platform.LINKEDIN, String(start), () =>
      ports.linkedInService.listPostComments(
        scope.organizationId,
        credential.brandId,
        String(post.externalId),
        { limit, start },
        credential.id,
      ),
    );
  } catch (error: unknown) {
    if (
      error instanceof SocialInboxProviderError &&
      isProviderForbidden(error.cause)
    ) {
      ports.warn?.(
        'Skipping LinkedIn comment sync after 403 Forbidden (token lacks comment read scope)',
        { credentialId: credential.id, organizationId: scope.organizationId },
      );
      return null;
    }
    throw error;
  }
}

/** Returns false when this account may not read comments. */
async function ingestPostComments(
  query: Omit<CommentPageQuery, 'start'>,
  counts: { conversationsCreated: number; messagesCreated: number },
  ports: LinkedInInboxIngestionPorts,
): Promise<boolean> {
  const { credential, post, scope } = query;
  // Every comment received took a position in LinkedIn's list, so the next
  // new one is at or after this count. The brand's own replies take
  // positions too: read on until a page brings something new.
  let start: number | undefined = await ports.countReceivedMessages({
    organizationId: scope.organizationId,
    platform: Platform.LINKEDIN,
    postId: post.id,
  });
  const createdBefore = counts.messagesCreated;
  while (start !== undefined && counts.messagesCreated === createdBefore) {
    const page = await readCommentPage({ ...query, start }, ports);
    if (!page) return false;
    await ports.ingestBatch(
      page.comments.map((comment) => ({
        input: {
          ...accountFieldsFromCredential(credential, scope.userId),
          body: comment.text,
          brandId: post.brandId,
          conversationType: SocialConversationType.COMMENT,
          createdAt: comment.createdAt,
          credentialId: credential.id,
          externalConversationId: comment.threadId,
          externalMessageId: comment.commentId,
          externalParentId: comment.replyToUrn,
          externalThreadId: comment.threadId,
          organizationId: scope.organizationId,
          participantExternalId: comment.authorExternalId,
          participantName: comment.authorName ?? comment.authorExternalId,
          platform: Platform.LINKEDIN,
          postId: post.id,
          sourceContentId: String(post.externalId),
          sourceContentTitle: post.label ?? post.description.slice(0, 120),
          sourceContentType: 'post',
          sourceContentUrl: post.url ?? undefined,
        },
        messageId: comment.commentId,
        threadId: comment.threadId,
      })),
      scope.organizationId,
      Platform.LINKEDIN,
      counts,
    );
    start = page.nextStart;
  }
  return true;
}

export const ingestLinkedInInboxComments = traced(
  'ingestLinkedInInboxComments',
  async (
    scope: SocialInboxScope,
    options: { credentialId?: string; limit?: number },
    ports: LinkedInInboxIngestionPorts,
  ): Promise<{ conversationsCreated: number; messagesCreated: number }> => {
    const limit = boundLimit(options.limit ?? 25);
    const credentials = await ports.findConnectedCredentials(
      scope,
      ports.linkedInPlatform,
      options.credentialId,
    );
    const counts = { conversationsCreated: 0, messagesCreated: 0 };

    for (const credential of credentials) {
      const brandId = credential.brandId;
      if (!brandId) {
        continue;
      }

      // Reading LinkedIn comments via /v2/socialActions requires r_member_social
      // or r_organization_social; standard w_member_social is publish-only.
      const hasCommentReadScope =
        credential.grantedScopes?.includes('r_member_social') ||
        credential.grantedScopes?.includes('r_organization_social');
      if (credential.grantedScopesCapturedAt && !hasCommentReadScope) {
        ports.warn?.(
          'Skipping LinkedIn comment sync: credential lacks r_member_social/r_organization_social scope',
          { credentialId: credential.id, organizationId: scope.organizationId },
        );
        continue;
      }

      const posts = await ports.prisma.post.findMany({
        orderBy: OWNED_INBOX_POST_ORDER_BY,
        select: {
          brandId: true,
          description: true,
          externalId: true,
          id: true,
          label: true,
          url: true,
        },
        take: 20,
        where: scopedWhere(
          scope.organizationId,
          ownedPublicInboxPostFilter(Platform.LINKEDIN, credential),
        ),
      });

      for (const post of posts) {
        const isReadable = await ingestPostComments(
          { credential: { ...credential, brandId }, limit, post, scope },
          counts,
          ports,
        );
        if (!isReadable) break;
      }
    }

    return counts;
  },
);

/** LinkedIn DMs require mailbox scope; `w_member_social` does not permit them. */
export const ingestLinkedInInboxDms = traced(
  'ingestLinkedInInboxDms',
  async (
    scope: SocialInboxScope,
    options: { credentialId?: string },
    ports: LinkedInInboxIngestionPorts,
  ): Promise<{ conversationsCreated: number; messagesCreated: number }> => {
    const credentials = await ports.findConnectedCredentials(
      scope,
      ports.linkedInPlatform,
      options.credentialId,
    );
    const counts = { conversationsCreated: 0, messagesCreated: 0 };

    for (const credential of credentials) {
      const brandId = credential.brandId;
      if (!brandId) {
        continue;
      }

      const listing = await ports.pollProvider(
        Platform.LINKEDIN,
        undefined,
        () =>
          ports.linkedInService.listDirectMessages(
            scope.organizationId,
            brandId,
            credential.id,
          ),
      );

      if (!listing.isPermitted) {
        continue;
      }

      if (listing.isImplemented === false) {
        throw new SocialInboxProviderError(
          listing.reason ?? LINKEDIN_DM_NOT_IMPLEMENTED_REASON,
          { platform: Platform.LINKEDIN },
        );
      }

      for (const thread of listing.threads) {
        const orderedMessages = [...thread.messages].sort(
          (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
        );

        await ports.ingestBatch(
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
                message.senderExternalId ?? thread.participantExternalId,
              participantName: message.senderName ?? thread.participantName,
              platform: Platform.LINKEDIN,
            },
            messageId: message.messageId,
            threadId: thread.conversationId,
          })),
          scope.organizationId,
          Platform.LINKEDIN,
          counts,
        );
      }
    }

    return counts;
  },
);
