/** A Library image to save as a character of a brand (POST /personas/from-sheet). */
export interface SaveCharacterParams {
  assetId: string;
  brandId?: string;
  handle: string;
  label: string;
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
