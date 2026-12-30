import type {
  LibraryElementKind,
  LibraryElementType,
} from '../../enums/library-element.enum';
import type { PersonaAvailabilityMode } from '../../enums/persona.enum';

/** One row of the References list: a character or a Library element. */
export interface LibraryElementListItem {
  availabilityMode: PersonaAvailabilityMode;
  availableBrandCount?: number;
  availableBrandIds: string[];
  /** First reference file, shown as the cover. */
  coverIngredientId: string | null;
  description: string | null;
  /** Owning organization of a character granted to this one (#6037). */
  grantedByOrganizationName?: string | null;
  handle: string | null;
  id: string;
  isGranted?: boolean;
  isShared?: boolean;
  kind: LibraryElementKind;
  label: string;
  owningBrandId: string | null;
  owningBrandName?: string | null;
  /** Every live reference file, cover first. */
  referenceIngredientIds: string[];
  updatedAt: string;
}

export interface CreateLibraryElementInput {
  availability?: {
    brandIds?: string[];
    mode: PersonaAvailabilityMode;
  };
  description?: string;
  handle: string;
  label: string;
  /** Library assets linked as reference files, in order. The first is the cover. */
  referenceIngredientIds?: string[];
  /** The image the element is made from. It must be validated. */
  sourceIngredientId?: string;
  type: LibraryElementType;
}
