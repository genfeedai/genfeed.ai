export type TwitterConversationReply = {
  id: string;
  text: string;
  createdAt?: Date;
  authorId?: string;
  authorUsername?: string;
  authorName?: string;
  authorFollowersCount?: number;
  inReplyToId: string | null;
  /** Account the reply answers; the author itself on a thread segment. */
  inReplyToUserId?: string;
  metrics?: {
    likes: number;
    comments: number;
    shares: number;
  };
};
export type TwitterTweetDetail = {
  authorId?: string;
  authorUsername?: string;
  conversationId?: string;
  createdAt?: string;
  id: string;
  likeCount?: number;
  repliedToAuthorId?: string;
  repliedToId?: string;
  replyCount?: number;
  retweetCount?: number;
  text: string;
  url: string;
};
