import type {
  InstagramConversationThread,
  InstagramGraphCommentNode,
  InstagramGraphConversationNode,
  InstagramMediaComment,
} from '@genfeedai/contracts/interfaces/integrations/instagram.interface';

const INSTAGRAM_COMMENT_NODE_FIELDS =
  'id,text,timestamp,username,from{id,username}';
export const INSTAGRAM_COMMENT_FIELDS = `${INSTAGRAM_COMMENT_NODE_FIELDS},replies{${INSTAGRAM_COMMENT_NODE_FIELDS}}`;
export const INSTAGRAM_MESSAGE_NODE_FIELDS =
  'id,message,created_time,from{id,username,name}';

export function boundGraphLimit(limit: number): number {
  return Math.min(Math.max(Math.floor(limit), 1), 100);
}

function toGraphDate(value?: string): Date {
  const parsed = value ? new Date(value) : new Date();
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

/**
 * Flatten a top-level comment plus its replies into one list, with every entry
 * carrying the top-level comment id as its thread id — the same shape the
 * YouTube ingestion path consumes.
 */
export function toMediaComments(
  node: InstagramGraphCommentNode,
): InstagramMediaComment[] {
  const threadId = node.id;

  if (!threadId) {
    return [];
  }

  return [node, ...(node.replies?.data ?? [])].flatMap((comment) => {
    if (!comment.id || !comment.text) {
      return [];
    }

    return [
      {
        authorExternalId: comment.from?.id,
        authorUsername: comment.from?.username ?? comment.username,
        commentId: comment.id,
        createdAt: toGraphDate(comment.timestamp),
        text: comment.text,
        threadId,
      },
    ];
  });
}

export function toConversationThread(
  node: InstagramGraphConversationNode,
  accountExternalId: string,
): InstagramConversationThread[] {
  if (!node.id) {
    return [];
  }

  const participant = (node.participants?.data ?? []).find(
    (entry) => entry.id && entry.id !== accountExternalId,
  );

  // Only the counterparty's messages become inbox messages. Our own sends are
  // recorded when the DM action runs, so ingesting them back would duplicate
  // the outbound side of the thread as inbound.
  const messages = (node.messages?.data ?? []).flatMap((message) => {
    if (
      !message.id ||
      !message.message ||
      message.from?.id === accountExternalId
    ) {
      return [];
    }

    return [
      {
        createdAt: toGraphDate(message.created_time),
        messageId: message.id,
        senderExternalId: message.from?.id,
        senderName: message.from?.name,
        senderUsername: message.from?.username,
        text: message.message,
      },
    ];
  });

  return [
    {
      conversationId: node.id,
      messages,
      participantExternalId: participant?.id,
      participantName: participant?.name,
      participantUsername: participant?.username,
      unreadCount:
        typeof node.unread_count === 'number' ? node.unread_count : undefined,
      updatedAt: node.updated_time ? toGraphDate(node.updated_time) : undefined,
    },
  ];
}
