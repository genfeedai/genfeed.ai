import type { LibraryAssetMoveRefusalReason } from '@genfeedai/contracts/interfaces';

/** The brand an asset is for; `null` is every brand of the organization. */
export interface AssetAudience {
  brandId: string | null;
  organizationId: string;
}

export interface MoveTarget extends AssetAudience {
  brandId: string;
}

export interface MovableTag {
  brandId: string | null;
  id: string;
  isDeleted: boolean;
  organizationId: string | null;
  userId: string | null;
}

export interface MovableFolder {
  brandId: string | null;
  isDeleted: boolean;
  organizationId: string;
}

/**
 * Raised inside one asset's move transaction to roll it back and report the
 * asset as refused for this reason.
 */
export class LibraryAssetMoveRefusedError extends Error {
  constructor(readonly reason: LibraryAssetMoveRefusalReason) {
    super(`Library asset move refused: ${reason}`);
    this.name = 'LibraryAssetMoveRefusedError';
  }
}

/**
 * Whether an asset of the target brand may carry this tag: the same rule as
 * `assertTagsVisibleToBrand`. A brand sees its own tags, the organization-wide
 * tags and the legacy default tags; a deleted tag is never kept.
 */
export function isTagVisibleToTarget(
  tag: MovableTag,
  target: AssetAudience,
): boolean {
  if (tag.isDeleted) {
    return false;
  }
  if (tag.organizationId === null) {
    return tag.brandId === null && tag.userId === null;
  }
  return (
    tag.organizationId === target.organizationId &&
    (tag.brandId === null || tag.brandId === target.brandId)
  );
}

/**
 * Whether the asset keeps its folder: only a live folder of the target
 * organization that is shared or belongs to the target brand. A move to
 * another organization always clears it, as folders never cross organizations.
 */
export function isFolderKeptForTarget(
  folder: MovableFolder | null,
  target: AssetAudience,
): boolean {
  return (
    folder !== null &&
    !folder.isDeleted &&
    folder.organizationId === target.organizationId &&
    (folder.brandId === null || folder.brandId === target.brandId)
  );
}
