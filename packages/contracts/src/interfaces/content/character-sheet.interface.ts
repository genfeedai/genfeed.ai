import type { PersonaAvailabilityMode } from '../../enums/persona.enum';

export type BrandCharacterSheetStep = 'describe' | 'candidate' | 'approve';

export interface CharacterAvailability {
  availabilityMode: PersonaAvailabilityMode;
  availableBrandIds: string[];
}

/** Accepts both the contract enum and Prisma's persisted label union. */
export interface PersonaAvailabilityFields {
  availabilityMode?: `${PersonaAvailabilityMode}` | null;
  availableBrandIds?: readonly string[] | null;
  brandId?: string | null;
}

export interface CharacterAvailabilityInput {
  brandIds?: string[];
  mode: PersonaAvailabilityMode;
}

export interface BrandCharacterListItem {
  availabilityMode?: PersonaAvailabilityMode;
  availableBrandCount?: number;
  availableBrandIds?: string[];
  avatarIngredientId?: string | null;
  /** Owning organization of a character granted to this one (#6037). */
  grantedByOrganizationName?: string | null;
  handle?: string | null;
  id: string;
  isGranted?: boolean;
  isShared?: boolean;
  label: string;
  owningBrandId?: string | null;
  owningBrandName?: string | null;
  /** Every live reference image of the character, primary first. */
  referenceIngredientIds: string[];
  /** The Library voice saved with the character. */
  voiceIngredientId?: string | null;
}

/**
 * One reference image of a character. `position` is its index among the live
 * references (0 = primary, mirrored to `avatarIngredientId`).
 */
export interface CharacterReferenceItem {
  ingredientId: string;
  position: number;
}

export interface CharacterReferencesInput {
  ingredientIds: string[];
}

export interface CharacterReferenceUsageCharacter {
  handle: string | null;
  id: string;
  label: string;
}

/** Characters of the organization that use an asset as a reference image. */
export interface CharacterReferenceUsage {
  characters: CharacterReferenceUsageCharacter[];
  ingredientId: string;
}

/** What still uses a character, for the warning before it is deleted. */
export interface CharacterUsage {
  connectedAccountCount: number;
  /** Other organizations that can use the character. */
  grantedOrganizationNames: string[];
  hasVoice: boolean;
  isAutopilotEnabled: boolean;
  /**
   * Something in a brand the caller cannot open uses it as well. The counts
   * leave that out, and only an owner or admin can merge the character away.
   */
  isUsedInOtherBrands: boolean;
  /** Library assets made with the character. */
  mediaCount: number;
  pictureCount: number;
  postCount: number;
  /** Posts waiting to go out. */
  scheduledPostCount: number;
  trainingCount: number;
}

/** What merging a duplicate into a character does, before it is done. */
export interface CharacterMergePreview {
  /** Brands that gain the kept character; `null` when that is every brand. */
  addedBrandNames: string[] | null;
  /** The duplicate's autopilot is on and the kept character's is off. */
  isAutopilotStopping: boolean;
  /** The kept character has no voice and takes the duplicate's. */
  isVoiceMoving: boolean;
  /** Duplicate's pictures that do not fit; they stay in the Library. */
  leftOutIngredientIds: string[];
  /** Organizations the kept character is shared with; they see the added pictures. */
  organizationNamesGainingPictures: string[];
  /** The kept character's pictures after the merge, in order. */
  referenceIngredientIds: string[];
  /** What uses the duplicate today and moves over. */
  usage: CharacterUsage;
}

export interface BrandCharacterCandidate {
  id: string;
  url: string;
}

export interface ComposeCharacterSheetPromptInput {
  description: string;
  isNonHumanoid?: boolean;
}

export interface ComposeCharacterSheetPromptResult {
  prompt: string;
}

export interface CreatePersonaFromSheetInput {
  assetId: string;
  availability?: CharacterAvailabilityInput;
  handle: string;
  label: string;
}

export interface GenerateCharacterSheetInput {
  brandId: string;
  description: string;
  isNonHumanoid: boolean;
  seed?: number;
}

export interface CharacterImageInspection {
  id: string;
  hasFace: boolean | null;
  isCharacter: boolean | null;
  characterId: string | null;
  handle: string | null;
  label: string | null;
}

/** An active use-only grant of a character to another organization (#6037). */
export interface CharacterGrantItem {
  availabilityMode: PersonaAvailabilityMode;
  availableBrandIds: string[];
  grantedAt: string;
  id: string;
  recipientOrganizationId: string;
  recipientOrganizationName: string;
}

export interface CharacterGrantInput {
  brandIds?: string[];
  mode: PersonaAvailabilityMode;
  recipientOrganizationId: string;
}

export interface GrantableOrganization {
  brands: Array<{ id: string; label: string; logoUrl: string | null }>;
  id: string;
  label: string;
  logoUrl: string | null;
}
