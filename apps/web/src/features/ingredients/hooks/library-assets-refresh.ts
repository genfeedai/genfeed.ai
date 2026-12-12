import { LibraryReviewState, LibraryShelf } from '@genfeedai/contracts';
import { LIBRARY_ASSETS_REFRESH_EVENT } from '@genfeedai/contracts/constants';
import type {
  IFilters,
  IIngredient,
  ILibraryAssetsRefreshDetail,
} from '@genfeedai/contracts/interfaces';

type AssetChange =
  | { kind: 'move'; ids: string[]; folderId: string | null }
  | { kind: 'review'; ids: string[]; state: LibraryReviewState | null }
  | { kind: 'requested'; ids: string[] }
  | { kind: 'tagDeleted'; tagId: string };

interface LibraryRefresh extends ILibraryAssetsRefreshDetail {
  change?: AssetChange;
}

export function applyLibraryChange(
  rows: IIngredient[],
  change: AssetChange,
  query: IFilters,
) {
  if (change.kind === 'tagDeleted') {
    return rows.map((asset) =>
      asset.tags?.some((tag) => tag.id === change.tagId)
        ? {
            ...asset,
            tags: asset.tags.filter((tag) => tag.id !== change.tagId),
          }
        : asset,
    );
  }
  const ids = new Set(change.ids);
  return rows.flatMap((asset) => {
    if (!ids.has(asset.id)) return [asset];
    if (change.kind === 'move') {
      if (
        (query.folder && change.folderId !== query.folder) ||
        (query.shelf === LibraryShelf.UNSORTED && change.folderId)
      )
        return [];
      return [{ ...asset, folderId: change.folderId, folder: change.folderId }];
    }
    const reviewState =
      change.kind === 'review'
        ? change.state
        : asset.reviewState === LibraryReviewState.CHANGES_REQUESTED
          ? asset.reviewState
          : LibraryReviewState.IN_REVIEW;
    return [{ ...asset, reviewState }];
  });
}

export function readLibraryAssetsRefreshDetail(
  event: Event,
): LibraryRefresh | undefined {
  if (!(event instanceof CustomEvent)) {
    return undefined;
  }

  const detail: unknown = event.detail;
  if (
    typeof detail !== 'object' ||
    detail === null ||
    !('isListRefresh' in detail) ||
    typeof detail.isListRefresh !== 'boolean'
  ) {
    return undefined;
  }

  return detail as LibraryRefresh;
}

export function dispatchLibraryAssetsRefresh(detail: LibraryRefresh): void {
  if (typeof window === 'undefined') {
    return;
  }

  window.dispatchEvent(
    new CustomEvent<LibraryRefresh>(LIBRARY_ASSETS_REFRESH_EVENT, {
      detail,
    }),
  );
}

/** True unless the sender already updated the asset list. */
export function libraryAssetsRefreshIncludesList(event: Event): boolean {
  return readLibraryAssetsRefreshDetail(event)?.isListRefresh !== false;
}
