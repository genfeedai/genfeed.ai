/**
 * Facebook API response types
 */

/**
 * Facebook Page information from Graph API
 */
export interface FacebookPage {
  id: string;
  name?: string;
  access_token?: string;
  category?: string;
  picture?: {
    data?: {
      url?: string;
    };
  };
}

/**
 * Facebook Insights metric data
 */
export interface FacebookInsight {
  name: string;
  values?: Array<{
    value: number;
  }>;
}

/**
 * Facebook post reaction type
 */
export interface FacebookReaction {
  type: string;
}

export interface MetaPageIdentity {
  pageId?: string;
}
export interface MetaPageAccess {
  pageId: string;
  accessToken: string;
}
export interface MetaPageListResponse {
  data?: FacebookPage[];
  paging?: { cursors?: { after?: string }; next?: string };
}

/** A Facebook Page the connected user manages. */
export interface IFacebookManagedPage {
  id: string;
  name: string;
  category?: string;
  /** Page picture URL. */
  picture?: string;
}

/** One Facebook Page a pending connection can choose. */
export interface IFacebookPageCandidate extends IFacebookManagedPage {
  /** Another live credential of the brand already holds this Page. */
  isAlreadyConnected: boolean;
}

/** One comment (or reply) on a post of a connected Facebook Page. */
export interface IFacebookPageComment {
  authorExternalId?: string;
  authorName?: string;
  commentId: string;
  createdAt: Date;
  /** The Page itself wrote this comment, so it is an outbound reply. */
  isFromPage: boolean;
  postId: string;
  postTitle?: string;
  postUrl?: string;
  text: string;
  /** The top-level comment this one belongs to (its own id when top-level). */
  threadId: string;
}

/** A Graph comment node as the Page's `published_posts` edge returns it. */
export interface IFacebookGraphComment {
  created_time?: string;
  from?: { id?: string; name?: string };
  id: string;
  message?: string;
  parent?: { id?: string };
}

/** A Page post with the comments Graph expanded onto it. */
export interface IFacebookGraphPost {
  comments?: { data?: IFacebookGraphComment[] };
  id: string;
  message?: string;
  permalink_url?: string;
}

/** One message in a Messenger conversation with a connected Facebook Page. */
export interface IFacebookMessengerMessage {
  createdAt: Date;
  messageId: string;
  senderExternalId?: string;
  senderName?: string;
  text: string;
}

/** A Messenger conversation, with the messages the person sent the Page. */
export interface IFacebookMessengerThread {
  conversationId: string;
  /** Only the person's messages: the Page's own sends are stored when sent. */
  messages: IFacebookMessengerMessage[];
  participantExternalId?: string;
  participantName?: string;
}

/** A Graph conversation node as the Page's `conversations` edge returns it. */
export interface IFacebookGraphConversation {
  id?: string;
  messages?: {
    data?: Array<{
      created_time?: string;
      from?: { id?: string; name?: string };
      id?: string;
      message?: string;
    }>;
  };
  participants?: { data?: Array<{ id?: string; name?: string }> };
  updated_time?: string;
}

/** Where a Facebook live video stands on its post. */
export type FacebookLiveState = 'live' | 'ended';

/**
 * A live video created on a connected Facebook Page. The stream key is returned
 * once, to the user who started the video, and is never stored or logged.
 */
export interface IFacebookLiveVideo {
  endedAt?: string;
  liveVideoId: string;
  permalinkUrl?: string;
  postId: string;
  state: FacebookLiveState;
  streamKey?: string;
  streamUrl?: string;
}

/** A Graph live video node as the Page's `live_videos` edge returns it. */
export interface IFacebookGraphLiveVideo {
  id?: string;
  permalink_url?: string;
  secure_stream_url?: string;
  status?: string;
}

/** The person who signed in to Facebook. */
export interface FacebookSignInProfile {
  id: string;
  name: string;
}

/** What one Facebook sign-in writes to its credential. */
export interface FacebookSignInConnection {
  accessToken: string;
  accessTokenExpiry?: Date;
  grantedScopes?: string[];
  grantedScopesCapturedAt?: Date;
  isDeleted: boolean;
  oauthState: string;
}
