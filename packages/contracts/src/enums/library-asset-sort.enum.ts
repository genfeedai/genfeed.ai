/**
 * Orders an agent can ask for when it lists Library assets (`get_assets`).
 * They match the Library's own sort menu: newest, oldest, recently updated and
 * name A–Z. Product words, not columns, so the tool schema stays readable.
 */
export enum LibraryAssetSort {
  NEWEST = 'newest',
  OLDEST = 'oldest',
  UPDATED = 'updated',
  NAME = 'name',
}

export const LIBRARY_ASSET_SORTS: readonly LibraryAssetSort[] = [
  LibraryAssetSort.NEWEST,
  LibraryAssetSort.OLDEST,
  LibraryAssetSort.UPDATED,
  LibraryAssetSort.NAME,
];

/** Narrow an arbitrary value to a `LibraryAssetSort`, or `undefined`. */
export function parseLibraryAssetSort(
  value?: unknown,
): LibraryAssetSort | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }

  const normalized = value.trim().toLowerCase();

  return LIBRARY_ASSET_SORTS.find((sort) => sort === normalized);
}
