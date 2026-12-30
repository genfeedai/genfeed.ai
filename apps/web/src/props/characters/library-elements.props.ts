import type { LibraryElementKind } from '@genfeedai/contracts';
import type {
  BrandCharacterListItem,
  CreateLibraryElementInput,
} from '@genfeedai/contracts/interfaces';
import type { IPageTotals } from '@genfeedai/contracts/interfaces/core/api.interface';
import type {
  LibraryElementsService,
  UpdateLibraryElementInput,
} from '@services/content/library-elements.service';
import type { PersonasService } from '@services/content/personas.service';

/** One row of the References table: a character, location, style or prop. */
export interface ReferenceRow extends BrandCharacterListItem {
  description?: string | null;
  kind: LibraryElementKind;
}

export interface ReferencesListServices {
  elements: LibraryElementsService;
  personas: PersonasService;
}

export interface ReferencesList {
  isLoadFailed: boolean;
  isLoading: boolean;
  /** Call after a listed row was removed: steps back from a page it emptied. */
  leaveEmptiedPage: () => void;
  pageTotals: IPageTotals;
  references: ReferenceRow[];
  /** Back to page 1, for a new search or type. */
  resetPage: () => void;
  retry: () => void;
}

export interface ReferencesTableProps {
  /** Whether the selected brand may manage the character; defaults to every non-granted one. */
  canManageCharacter?: (character: BrandCharacterListItem) => boolean;
  canManageSharing: boolean;
  /** A search or type filter is on, so empty means "no match", not "none yet". */
  isFiltered?: boolean;
  isLoadFailed?: boolean;
  isLoading: boolean;
  onEditElement: (element: ReferenceRow) => void;
  onManageAvailability: (character: BrandCharacterListItem) => void;
  onManageReferences: (character: BrandCharacterListItem) => void;
  onMerge: (character: BrandCharacterListItem) => void;
  onRemove: (character: BrandCharacterListItem) => void;
  onRemoveElement: (element: ReferenceRow) => void;
  onRetry?: () => void;
  references: ReferenceRow[];
}

export interface ElementDialogProps {
  /** The element being edited; absent when creating a new one. */
  element?: ReferenceRow;
  isBusy: boolean;
  onClose: () => void;
  onCreate: (input: CreateLibraryElementInput) => Promise<boolean>;
  onUpdate: (id: string, input: UpdateLibraryElementInput) => Promise<boolean>;
  /** A Library image to make the new element from: its cover to begin with. */
  sourceIngredientId?: string;
}

/** One opening of the element dialog; every opening gets its own id. */
export interface ElementDialogSession {
  element?: ReferenceRow;
  id: number;
}

export interface LibraryElementsControls {
  create: (input: CreateLibraryElementInput) => Promise<boolean>;
  isBusy: boolean;
  /** Resolves to whether the element is gone. */
  remove: (element: ReferenceRow) => Promise<boolean>;
  update: (id: string, input: UpdateLibraryElementInput) => Promise<boolean>;
}
