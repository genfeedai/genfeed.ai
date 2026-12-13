import type {
  ILibraryAutoSortGroup,
  ILibraryAutoSortItem,
} from '@genfeedai/contracts/api-types/contracts';

/** One suggested folder in the review: its label as the member left it. */
export interface LibraryAutoSortGroupCardProps {
  excludedIds: ReadonlySet<string>;
  group: ILibraryAutoSortGroup;
  isDisabled: boolean;
  label: string;
  onLabelChange: (label: string) => void;
  onToggleItem: (id: string) => void;
}

export interface LibraryAutoSortThumbnailProps {
  /** Omitted for an image the member cannot keep or drop (unsorted ones). */
  onToggle?: () => void;
  isExcluded?: boolean;
  isDisabled?: boolean;
  item: ILibraryAutoSortItem;
}
