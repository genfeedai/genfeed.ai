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
  /** Where the next sync goes on in the middle of a post's list. */
  sweepPosition: {
    read: (postId: string) => Promise<number | null>;
    write: (postId: string, start: number) => Promise<unknown>;
  };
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

/** Reads and stores one page, or null when this account may not read comments. */
async function ingestCommentPage(
  query: CommentPageQuery,
  counts: { conversationsCreated: number; messagesCreated: number },
  ports: LinkedInInboxIngestionPorts,
): Promise<LinkedInInboxCommentPage | null> {
  const { credential, post, scope } = query;
  const page = await readCommentPage(query, ports);
  if (!page) return null;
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
  return page;
}

/**
 * Reads at most three pages of a post's comments: the first, the last, and one
 * in between that moves on with every sync and starts over at the end.
 *
 * LinkedIn does not document the order of this list and it is not confirmed
 * against the live API, so nothing here relies on it: new comments are on the
 * first page if the newest come first and on the last if the oldest do. Nor
 * does it rely on how many comments are stored, which a deletion on LinkedIn
 * puts out of step with the list. The moving page brings what both ends miss:
 * the rest of a long list, and comments a deletion moved to a page already
 * read, which the next round finds.
 *
 * Returns false when this account may not read comments.
 */
async function ingestPostComments(
  query: Omit<CommentPageQuery, 'start'>,
  counts: { conversationsCreated: number; messagesCreated: number },
  ports: LinkedInInboxIngestionPorts,
): Promise<boolean> {
  const { limit, post } = query;
  const ingestPage = (start: number) =>
    ingestCommentPage({ ...query, start }, counts, ports);

  const first = await ingestPage(0);
  if (!first) return false;
  if (first.nextStart === undefined) return true;

  const reached = (await ports.sweepPosition.read(post.id)) ?? 0;
  const isPastEnd = first.total !== undefined && reached >= first.total;
  const start = isPastEnd
    ? first.nextStart
    : Math.max(reached, first.nextStart);
  const middle = await ingestPage(start);
  if (!middle) return false;
  // Kept after the page is stored, so a failed sync reads it again.
  await ports.sweepPosition.write(post.id, middle.nextStart ?? 0);

  const lastStart = (middle.total ?? first.total ?? 0) - limit;
  if (middle.nextStart === undefined || lastStart <= start) return true;
  return (await ingestPage(lastStart)) !== null;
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
