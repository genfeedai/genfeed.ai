export type ExtensionPublicationPlatform =
  | 'twitter'
  | 'linkedin'
  | 'reddit'
  | 'youtube'
  | 'instagram'
  | 'facebook'
  | 'tiktok';

export type ExtensionPublicationObservedVisibility =
  | 'public'
  | 'private'
  | 'unlisted'
  | 'unknown';

export interface ExtensionPublicationAuthor {
  externalId?: string;
  handle?: string;
}

export interface ExtensionPublicationCaptureInput {
  brandId: string;
  platform: ExtensionPublicationPlatform;
  publicationKind: 'post' | 'reply';
  url?: string;
  contextUrl?: string;
  externalId?: string;
  description: string;
  publicationDate: string;
  author?: ExtensionPublicationAuthor;
  observedVisibility?: ExtensionPublicationObservedVisibility;
}

export interface ExtensionPublicationCaptureScope {
  organizationId: string;
  userId: string;
  brandId: string;
}

export type ExtensionPublicationAnalyticsAvailability =
  | 'api-access-required'
  | 'eligible'
  | 'missing-external-id'
  | 'missing-credential'
  | 'unsupported-platform'
  | 'unsupported-publication-kind'
  | 'provider-id-unresolved';

export interface ExtensionPublicationUrlIdentity {
  kind:
    | 'instagram-shortcode'
    | 'linkedin-activity'
    | 'facebook-post-token'
    | 'platform-publication-id';
  value: string;
}

export interface ExtensionPublicationCaptureResult {
  /** The stored publication: a post, or the comment that holds a reply. */
  postId: string;
  isComment: boolean;
  created: boolean;
  source: string | null;
  externalId: string | null;
  url: string | null;
  contextUrl: string | null;
  urlKind: 'permalink' | 'context-only' | 'unavailable';
  credentialId: string | null;
  analyticsAvailability: ExtensionPublicationAnalyticsAvailability;
  observedVisibility: ExtensionPublicationObservedVisibility;
  urlIdentity: ExtensionPublicationUrlIdentity | null;
}

export interface TrackPostLinkInput {
  brandId: string;
  url: string;
  title?: string;
  publishedAt?: string;
}

export interface PublicationCaptureOptions {
  /**
   * `link`: a post link the user pasted. `source-post`: a post the brand's own
   * connected account published, as the provider returned it on sync.
   */
  origin: 'link' | 'source-post';
  /**
   * Where the publication sits in its conversation, read from the provider
   * (never from the caller). A reply or thread post is recorded under the
   * post it belongs to instead of standing alone in the posts list.
   */
  thread?: {
    conversationExternalId?: string;
    repliedToExternalId?: string;
    /** Who wrote the post it answers: another account makes it a reply. */
    repliedToAuthorId?: string;
  };
}
