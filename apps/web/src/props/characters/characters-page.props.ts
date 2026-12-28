import type { PersonaAvailabilityMode } from '@genfeedai/contracts';
import type {
  BrandCharacterCandidate,
  BrandCharacterListItem,
  BrandCharacterSheetStep,
  CharacterGrantItem,
  CharacterMergePreview,
  CharacterReferenceItem,
  GrantableOrganization,
  IIngredient,
  IPageTotals,
} from '@genfeedai/contracts/interfaces';

interface CharacterBrandOption {
  id: string;
  label: string;
}

export interface CharacterAvailabilityDraft {
  brandIds: string[];
  mode: PersonaAvailabilityMode;
}

export interface CharacterAvailabilityFieldsProps {
  brands: CharacterBrandOption[];
  draft: CharacterAvailabilityDraft;
  isDisabled?: boolean;
  onChange: (draft: CharacterAvailabilityDraft) => void;
  owningBrandId: string;
}

export interface CharacterOwnershipFieldsProps {
  brands: CharacterBrandOption[];
  character: BrandCharacterListItem;
  isMoving: boolean;
  onMove: (brandId: string) => Promise<void>;
}

interface CharacterAvailabilityControls {
  character: BrandCharacterListItem | null;
  close: () => void;
  draft: CharacterAvailabilityDraft;
  isMoving: boolean;
  isSaving: boolean;
  moveOwnership: (brandId: string) => Promise<void>;
  open: (character: BrandCharacterListItem) => void;
  save: () => Promise<void>;
  setDraft: (draft: CharacterAvailabilityDraft) => void;
}

export interface CharactersPageState {
  pageTotals: IPageTotals;
  approve: {
    availability: CharacterAvailabilityDraft;
    handle: string;
    setAvailability: (draft: CharacterAvailabilityDraft) => void;
    label: string;
    setHandle: (value: string) => void;
    setLabel: (value: string) => void;
  };
  applyReferences: (
    characterId: string,
    references: CharacterReferenceItem[],
  ) => void;
  availabilityControls: CharacterAvailabilityControls;
  brandId: string;
  brands: CharacterBrandOption[];
  candidate: BrandCharacterCandidate | null;
  canManageCharacter: (character: BrandCharacterListItem) => boolean;
  canManageSharing: boolean;
  characters: BrandCharacterListItem[];
  create: {
    description: string;
    isNonHumanoid: boolean;
    seed: string;
    setDescription: (value: string) => void;
    setIsNonHumanoid: (value: boolean) => void;
    setSeed: (value: string) => void;
  };
  discardCandidate: () => void;
  approveCandidate: () => void;
  createCharacter: () => Promise<void>;
  generateSheet: () => Promise<void>;
  isCreateDialogOpen: boolean;
  isCreating: boolean;
  isGenerating: boolean;
  isLoading: boolean;
  openCreateDialog: () => void;
  refreshCharacters: () => Promise<void>;
  setIsCreateDialogOpen: (isOpen: boolean) => void;
  step: BrandCharacterSheetStep;
}

export interface CharactersTableProps {
  /** A search or kind filter is on, so empty means "no match", not "none yet". */
  isFiltered?: boolean;
  /** Whether the selected brand may manage the character; defaults to every non-granted one. */
  canManageCharacter?: (character: BrandCharacterListItem) => boolean;
  canManageSharing: boolean;
  characters: BrandCharacterListItem[];
  isLoading: boolean;
  onCreate?: () => void;
  onManageAvailability: (character: BrandCharacterListItem) => void;
  onManageReferences: (character: BrandCharacterListItem) => void;
  onMerge: (character: BrandCharacterListItem) => void;
  onRemove: (character: BrandCharacterListItem) => void;
}

export interface CharacterPictureStripProps {
  character: BrandCharacterListItem;
  ingredients: ReadonlyMap<string, IIngredient>;
  /** Left out when the viewer may not change the pictures. */
  onAdd?: (character: BrandCharacterListItem) => void;
}

/** The dialog a row's menu opened, and for which character. */
export interface CharacterLifecycleSession {
  action: 'merge' | 'remove';
  character: BrandCharacterListItem;
}

export interface UseCharacterMergeOptions {
  /** Whether the viewer may change the character that would stay. */
  canMergeInto: (character: BrandCharacterListItem) => boolean;
  /** The duplicate: it becomes part of the one that is chosen. */
  character: BrandCharacterListItem;
  isOrganizationScope: boolean;
  onMerged: () => void;
}

export interface CharacterMergeDialogProps extends UseCharacterMergeOptions {
  onClose: () => void;
}

export interface CharacterMergeControls {
  choose: (characterId: string) => void;
  error: Error | null;
  isLoadingTargets: boolean;
  isMerging: boolean;
  kept: BrandCharacterListItem | undefined;
  merge: () => Promise<void>;
  preview: CharacterMergePreview | undefined;
  targets: BrandCharacterListItem[];
}

export interface CharacterDeleteDialogProps {
  character: BrandCharacterListItem;
  onClose: () => void;
  onDeleted: () => void;
  onMergeInstead: () => void;
}

export interface CharacterReferencesControls {
  add: () => void;
  isBusy: boolean;
  isFull: boolean;
  move: (index: number, direction: -1 | 1) => Promise<void>;
  referenceIds: string[];
  remove: (ingredientId: string) => Promise<void>;
  upload: () => void;
}

export interface UseCharacterReferencesOptions {
  character: BrandCharacterListItem;
  onChanged: (references: CharacterReferenceItem[]) => void;
}

export interface CharacterReferencesDialogProps {
  character: BrandCharacterListItem;
  onChanged: (references: CharacterReferenceItem[]) => void;
  onClose: () => void;
}

export interface CharacterAvailabilityDialogProps {
  brands: CharacterBrandOption[];
  controls: CharacterAvailabilityControls;
}

export interface CharacterCreateDialogProps {
  approve: CharactersPageState['approve'];
  brandId: string;
  brands: CharacterBrandOption[];
  canManageSharing: boolean;
  candidate: BrandCharacterCandidate | null;
  create: CharactersPageState['create'];
  discardCandidate: () => void;
  approveCandidate: () => void;
  createCharacter: () => Promise<void>;
  generateSheet: () => Promise<void>;
  isCreating: boolean;
  isGenerating: boolean;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  step: BrandCharacterSheetStep;
}

export interface CharacterGrantsState {
  grant: (input: {
    brandIds: string[];
    mode: PersonaAvailabilityMode;
    recipientOrganizationId: string;
  }) => Promise<void>;
  grants: CharacterGrantItem[];
  isLoading: boolean;
  isWorking: boolean;
  organizations: GrantableOrganization[];
  revoke: (grantId: string) => Promise<void>;
}

export interface BlockedCharacter {
  handle: string | null;
  id: string;
  label: string;
}

export interface BrandDeleteBlockedDialogProps {
  brandLabel: string;
  brandSlug?: string;
  characters: BlockedCharacter[];
  onClose: () => void;
  orgSlug?: string;
}

/** The character sheet wizard (#9744): describe, generate, review, create. */
export interface CharacterSheetWizardState {
  candidate: BrandCharacterCandidate | null;
  isCreating: boolean;
  isGenerating: boolean;
  step: BrandCharacterSheetStep;
}

export type CharacterSheetWizardAction =
  | { type: 'generate_started' }
  | { type: 'generate_succeeded'; candidate: BrandCharacterCandidate }
  | { type: 'generate_failed' }
  | { type: 'discarded' }
  | { type: 'approved' }
  | { type: 'create_started' }
  | { type: 'create_settled' };
