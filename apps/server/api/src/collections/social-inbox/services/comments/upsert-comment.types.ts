import type { CollectedReplyDetails } from '@api/collections/social-inbox/services/comments/comment-metadata.types';
import type { SocialMessageOrigin } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';

/** The client or an open transaction: writers call this inside their own. */
export type CommentStore = Pick<
  Prisma.TransactionClient,
  'post' | 'socialConversation' | 'socialMessage' | 'sourcePost'
>;

interface CommentSender {
  avatarUrl?: string | null;
  externalId?: string | null;
  handle?: string | null;
  name?: string | null;
}

export interface CommentIdentity {
  brandId: string;
  externalMessageId: string;
  organizationId: string;
  platform: string;
}

export interface UpsertCommentInput extends CommentIdentity {
  body: string;
  /** What a collector knew about it, for the feeds that show it. */
  collected?: CollectedReplyDetails | null;
  /** Platform id of the thread the comment is in. */
  conversationExternalId?: string | null;
  credentialId?: string | null;
  /** `outbound`: the brand wrote it. `observed`: someone else did. */
  direction: 'observed' | 'outbound';
  /** What the extension or a tracked link recorded; marks a captured reply. */
  extensionCapture?: Prisma.JsonObject | null;
  /** Platform id of the post or comment this one answers. */
  externalParentMessageId?: string | null;
  origin: SocialMessageOrigin;
  /** Platform id of the post it is under, where that does not name the thread. */
  postExternalId?: string | null;
  /** The Genfeed post it is under, when the writer already resolved it. */
  postId?: string | null;
  publishedAt?: Date | null;
  /** When it was first seen: its place in time when `publishedAt` is unknown. */
  seenAt?: Date | null;
  sender?: CommentSender;
  sourceUrl?: string | null;
  userId?: string | null;
}

export interface UpsertCommentResult {
  conversationId: string;
  id: string;
  isCreated: boolean;
}

/** Where a comment sits, resolved to the brand's stored rows. */
export interface CommentLinks {
  parentConversationId: string | null;
  parentMessageId: string | null;
  postId: string | null;
  sourcePostId: string | null;
}
