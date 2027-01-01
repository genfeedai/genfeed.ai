export type MediaDeliveryPurpose =
  | 'preview'
  | 'public-share'
  | 'public-og'
  /** The small copy of a public video that a tile plays. */
  | 'public-tile'
  | 'public-social';

/** Purposes that have a persisted derivative; `preview` is the live original. */
export type MediaVariantPurpose = Exclude<MediaDeliveryPurpose, 'preview'>;

export interface MediaDeliveryScope {
  organizationId: string;
  userId: string;
  brandId?: string;
  /**
   * Members whose own media this scope may also see: set only for a thread
   * view, where it is the thread owner and everyone who wrote in it.
   */
  participantUserIds?: readonly string[];
}

export interface MediaDeliveryGrant {
  id: string;
  url: string | null;
  thumbnailUrl?: string | null;
  expiresAt: string | null;
  state: 'READY' | 'PENDING' | 'FAILED' | 'UNSUPPORTED';
  purpose: MediaDeliveryPurpose | 'original-download';
}

export interface MediaDeliveryJobData {
  organizationId: string;
  ingredientId: string;
  sourceIdentity: string;
  purpose: MediaVariantPurpose;
}

export interface MediaResourceProjection {
  ingredientId: string;
  metadataId: string | null;
  grant: MediaDeliveryGrant;
  /** ISO time the retention sweep deleted the file, when it did. */
  storageExpiredAt?: string;
}

export interface MediaAssetProjection {
  assetId: string;
  url: string | null;
}

/** One still picture of a Clipper source, named by its project. */
export interface ClipperFrameReference {
  frameId: string;
  projectId: string;
}

export interface ClipperFrameProjection extends ClipperFrameReference {
  url: string;
}

export interface MediaPreviewState {
  sourceIdentity: string;
  grant: MediaDeliveryGrant | null;
}
