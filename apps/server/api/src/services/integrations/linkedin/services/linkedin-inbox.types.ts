export type LinkedInInboxComment = {
  commentId: string;
  threadId: string;
  text: string;
  createdAt: Date;
  authorExternalId?: string;
  authorName?: string;
};

type LinkedInInboxDmThread = {
  conversationId: string;
  participantExternalId?: string;
  participantName?: string;
  messages: Array<{
    messageId: string;
    text: string;
    createdAt: Date;
    senderExternalId?: string;
    senderName?: string;
  }>;
};

export type LinkedInDirectMessageListing = {
  isImplemented?: boolean;
  isPermitted: boolean;
  reason?: string;
  threads: LinkedInInboxDmThread[];
};
