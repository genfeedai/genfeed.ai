/**
 * Why one asset of a move to another brand stayed where it was. Nothing about
 * a refused asset changes.
 *
 * - `not_found`: no live asset with that id in the caller's organization.
 * - `not_editable`: the caller may not edit it (the bulk delete and tag rule).
 * - `already_in_brand`: it is in the target brand already.
 * - `in_progress`: it is still being generated or processed.
 * - `used_by_post`: a post shows it. Detach it from the post first.
 * - `used_by_character`: a character uses it as a reference, avatar or voice.
 * - `used_by_brand`: a brand or organization uses it as its voice, music or
 *   default avatar.
 * - `used_by_library_element`: a saved Library element references it.
 * - `move_failed`: the move of this asset failed and was rolled back.
 */
export type LibraryAssetMoveRefusalReason =
  | 'already_in_brand'
  | 'in_progress'
  | 'move_failed'
  | 'not_editable'
  | 'not_found'
  | 'used_by_brand'
  | 'used_by_character'
  | 'used_by_library_element'
  | 'used_by_post';

/** An asset that moved, read back from the database after the move. */
export interface ILibraryAssetMoved {
  id: string;
  brandId: string;
  organizationId: string;
  /** The folder it kept, or null: a folder the target brand cannot see is cleared. */
  folderId: string | null;
  /** Tag links dropped because the target brand cannot see those tags. */
  droppedTagIds: string[];
  /** The character attribution was cleared: characters belong to one organization. */
  isCharacterCleared: boolean;
}

export interface ILibraryAssetMoveRefusal {
  id: string;
  reason: LibraryAssetMoveRefusalReason;
}

export interface ILibraryAssetMoveResult {
  targetBrandId: string;
  targetOrganizationId: string;
  moved: ILibraryAssetMoved[];
  refused: ILibraryAssetMoveRefusal[];
}

/** A brand Library assets can be moved to. */
export interface ILibraryAssetMoveTargetBrand {
  id: string;
  label: string;
}

/** One organization of the caller and the brands they reach there. */
export interface ILibraryAssetMoveTargetOrganization {
  id: string;
  label: string;
  slug: string;
  brands: ILibraryAssetMoveTargetBrand[];
}

/** Every brand the caller can move Library assets to, by organization. */
export interface ILibraryAssetMoveTargets {
  organizations: ILibraryAssetMoveTargetOrganization[];
}
