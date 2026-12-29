import type {
  CharacterMergePreview,
  CharacterUsage,
} from '@genfeedai/contracts/interfaces';

/** A Library image to save as a character of a brand (POST /personas/from-sheet). */
export interface SaveCharacterParams {
  assetId: string;
  brandId?: string;
  handle: string;
  label: string;
}

/** The character and brand a picture change acts on. */
export interface CharacterPictureScope {
  brandId?: string;
  characterId: string;
}

/** A character's pictures after a change: Library asset ids, primary first. */
export interface CharacterPicturesResponse {
  characterId: string;
  pictureAssetIds: string[];
}

/** What uses a character, and what merging a duplicate into it would do. */
export interface CharacterCheckResponse {
  characterId: string;
  merge?: CharacterMergePreview;
  usage: CharacterUsage;
}

/** The character the API saved. */
export interface SavedCharacterResponse {
  brandId: string;
  handle: string;
  id: string;
  label: string;
  referenceIngredientIds: string[];
  status: string;
}
