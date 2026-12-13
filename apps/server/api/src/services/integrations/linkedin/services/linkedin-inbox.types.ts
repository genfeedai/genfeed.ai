export type LinkedInInboxComment = {
  commentId: string;
  threadId: string;
  /**
   * The top-level comment a reply answers, as a full `urn:li:comment:(…)`.
   * LinkedIn nests one level deep, so a reply to a nested comment answers
   * its parent.
   */
  replyToUrn?: string;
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

type LinkedInCommentElement = {
  $URN?: string;
  commentUrn?: string;
  id?: string;
  object?: string;
  actor?: string;
  created?: { time?: number };
  message?: { text?: string };
  parentComment?: string;
};

export type LinkedInCommentsResponse = {
  elements?: LinkedInCommentElement[];
};

/** How `LinkedInCommentsService` gets the connected member's credentials. */
export interface LinkedInMemberAuthResolvers {
  resolveAccessToken: (
    organizationId: string,
    brandId: string,
    credentialId?: string,
  ) => Promise<string>;
  resolveMemberAuth: (
    organizationId: string,
    brandId: string,
    credentialId?: string,
  ) => Promise<{ accessToken: string; authorUrn: string }>;
}
