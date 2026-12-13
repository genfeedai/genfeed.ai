import type {
  ILibraryAutoSortApplyGroup,
  ILibraryAutoSortGroup,
  LibraryAutoSortFiledKind,
} from '@genfeedai/contracts/api-types/contracts';

/**
 * What the review sends to apply. A group keeps its existing folder while the
 * member leaves the suggested label alone; a renamed group is filed by label,
 * which the server matches against the brand's folders before it creates one.
 * Groups the member emptied are left out.
 */
export function buildLibraryAutoSortApplyGroups(
  groups: readonly ILibraryAutoSortGroup[],
  labels: Readonly<Partial<Record<LibraryAutoSortFiledKind, string>>>,
  excludedIds: ReadonlySet<string>,
): ILibraryAutoSortApplyGroup[] {
  return groups.flatMap((group): ILibraryAutoSortApplyGroup[] => {
    const ingredientIds = group.items
      .map((item) => item.id)
      .filter((id) => !excludedIds.has(id));
    if (ingredientIds.length === 0) {
      return [];
    }
    const label = (labels[group.kind] ?? group.folderLabel).trim();
    if (group.folderId && label === group.folderLabel) {
      return [{ folderId: group.folderId, ingredientIds }];
    }
    return [{ ingredientIds, label }];
  });
}

/** True when a group that still files assets has no folder name left. */
export function hasBlankLibraryAutoSortLabel(
  groups: readonly ILibraryAutoSortApplyGroup[],
): boolean {
  return groups.some((group) => !group.folderId && !group.label);
}
