/** A piece of prepared content pinned into a private link at mint time. */
export interface IContentPreviewItemRef {
  kind: 'POST';
  id: string;
}

/**
 * Operator view of a private link. The raw token is only present on the mint
 * response and is never stored or returned again.
 */
export interface IContentPreview {
  id: string;
  warmupAccountId: string;
  items: IContentPreviewItemRef[];
  expiresAt: string;
  revokedAt?: string;
  claimedAt?: string;
  firstViewedAt?: string;
  lastViewedAt?: string;
  viewCount: number;
  ctaClickCount: number;
  createdAt: string;
  updatedAt: string;
  /** Only on the mint response. */
  token?: string;
  /** Only on the mint response: `<website>/@<handle>/invite/<token>`. */
  url?: string;
}

/** A draft of the prepared brand the operator can pin. */
export interface IContentPreviewDraft {
  id: string;
  platform?: string;
  text: string;
}

export interface IContentPreviewMintRequest {
  /** Draft posts to show, in this order. A thread brings its replies. */
  postIds: string[];
  /** Lifetime in days. Defaults to 14. */
  expiresInDays?: number;
}

export interface IContentPreviewExtendRequest {
  /** Days added from now (or from the current expiry when still in the future). */
  extendByDays: number;
}

export type IPublicContentPreviewMediaKind = 'image' | 'video';

export interface IPublicContentPreviewMedia {
  kind: IPublicContentPreviewMediaKind;
  /** Short-lived signed URL, issued again on every read. */
  url: string;
  expiresAt?: string;
  width?: number;
  height?: number;
}

export interface IPublicContentPreviewPost {
  text: string;
  media: IPublicContentPreviewMedia[];
}

export interface IPublicContentPreviewItem extends IPublicContentPreviewPost {
  /** Position-based id, unrelated to database ids. */
  id: string;
  /** Null while the draft has no network yet. */
  platform: string | null;
  /** The rest of a thread, in order. */
  replies: IPublicContentPreviewPost[];
}

/** Reviewed brand context only. Absent fields are omitted, never empty. */
export interface IPublicContentPreviewBrand {
  name: string;
  description?: string;
  tone?: string;
  style?: string;
  audience?: string[];
  values?: string[];
  messagingPillars?: string[];
  logoUrl?: string;
  /** Short-lived signed URL. Present only when the operator accepted the banner. */
  bannerUrl?: string;
}

/** Everything a logged-out visitor can read. Allowlist only. */
export interface IPublicContentPreview {
  id: string;
  expiresAt: string;
  /** The prepared brand's handle; the page answers only under it. */
  handle: string;
  /** True while "Claim this profile" can send the claim email. */
  isClaimable: boolean;
  brand: IPublicContentPreviewBrand;
  items: IPublicContentPreviewItem[];
}
