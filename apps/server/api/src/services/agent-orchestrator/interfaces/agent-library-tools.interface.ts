import type {
  IngredientOrigin,
  LibraryAssetSort,
  LibraryShelf,
  TagBulkAction,
  TagMatchMode,
} from '@genfeedai/contracts';

/** The `get_assets` filters read from a tool call, validated. */
export interface AgentLibraryFilters {
  /** A folder id, or `null` for assets in no folder. */
  folderId?: string | null;
  /** Trimmed `q`: part of an asset name, any case. */
  labelQuery?: string;
  origin?: IngredientOrigin;
  shelf?: LibraryShelf;
  sort?: LibraryAssetSort;
  tagMatch?: TagMatchMode;
}

/** One asset name change requested by `rename_assets`. */
export interface AgentAssetRename {
  assetId: string;
  description?: string;
  label: string;
}

/** A Library folder as the library tools return it. */
export interface AgentLibraryFolder {
  createdAt: string;
  description: string | null;
  id: string;
  /** `null`: shared with every brand of the organization. */
  brandId: string | null;
  name: string;
  parentId: string | null;
}

/** What one tag did across the assets of a `tag_assets` call. */
export type AgentAssetTagOutcome =
  | {
      action: TagBulkAction;
      changed: number;
      failedIds: string[];
      skippedIds: string[];
      tagId: string;
    }
  | { action: TagBulkAction; error: string; tagId: string };
