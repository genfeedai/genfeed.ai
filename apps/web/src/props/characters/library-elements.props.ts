import type { CreateLibraryElementInput } from '@genfeedai/contracts/interfaces';
import type { IPageTotals } from '@genfeedai/contracts/interfaces/core/api.interface';
import type {
  LibraryElement,
  UpdateLibraryElementInput,
} from '@services/content/library-elements.service';

export interface ElementDialogProps {
  /** The element being edited; absent when creating a new one. */
  element?: LibraryElement;
  isBusy: boolean;
  onClose: () => void;
  onCreate: (input: CreateLibraryElementInput) => Promise<boolean>;
  onUpdate: (id: string, input: UpdateLibraryElementInput) => Promise<boolean>;
}

/** One opening of the element dialog; every opening gets its own id. */
export interface ElementDialogSession {
  element?: LibraryElement;
  id: number;
}

export interface ElementsTableProps {
  /** A search or kind filter is on, so empty means "no match", not "none yet". */
  isFiltered?: boolean;
  elements: LibraryElement[];
  isLoadFailed: boolean;
  isLoading: boolean;
  onCreate?: () => void;
  onEdit: (element: LibraryElement) => void;
  onRemove: (element: LibraryElement) => void;
  onRetry: () => void;
}

export interface LibraryElementsControls {
  create: (input: CreateLibraryElementInput) => Promise<boolean>;
  currentPage: number;
  elements: LibraryElement[];
  isBusy: boolean;
  isLoadFailed: boolean;
  isLoading: boolean;
  pageTotals: IPageTotals;
  remove: (element: LibraryElement) => Promise<void>;
  retry: () => void;
  setPage: (page: number) => void;
  update: (id: string, input: UpdateLibraryElementInput) => Promise<boolean>;
}
