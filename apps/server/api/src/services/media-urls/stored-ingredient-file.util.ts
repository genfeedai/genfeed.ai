/** Splits an ingredient's object key into its storage type and file name. */
export const INGREDIENT_PATH_PATTERN = /^ingredients\/([^/]+)\/(.+)$/;

/**
 * Where the files service finds the file of an asset: an upload's file is not
 * named after its asset. An older asset without a stored key is found by id.
 */
export function resolveStoredIngredientFile(
  ingredient: { id: string; s3Key?: string | null },
  fallbackType: string,
): { key: string; type: string } {
  const stored = ingredient.s3Key?.match(INGREDIENT_PATH_PATTERN);
  return stored
    ? { key: stored[2], type: stored[1] }
    : { key: ingredient.id, type: fallbackType };
}
