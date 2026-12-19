/** What the API reports after deleting a post, and with it the media only it used. */
export interface PostRemovalResponse {
  /** True only when the provider confirmed the network copy is gone. */
  deletedOnPlatform: boolean;
  media: {
    deleted: string[];
    kept: { id: string; reason: 'not-editable' | 'used-by-another-post' }[];
  };
  /** The link to the draft the provider holds; never a public URL. */
  draftUrl: string | null;
  platform: string | null;
  platformDeletion: 'deleted' | 'not-published' | 'not-requested';
  postId: string;
  previousStatus: string;
  publishedUrl: string | null;
  verified: { mediaGone: boolean; postGone: boolean };
}

/** What deleting one Library asset reports, read back after the delete. */
export interface AssetRemovalResponse {
  assetId: string;
  /** True when a read of the asset no longer finds it. */
  verified: boolean;
}

/** Library assets to move, and the brand they move to (#13016). */
export interface AssetMoveParams {
  assetIds: string[];
  targetBrandId: string;
}
