const HTTP_URL_PATTERN = /^https?:\/\//i;

/**
 * The stored key of an image ingredient to copy from: its recorded `s3Key`,
 * else the key legacy uploads were stored under (`ingredients/images/<id>`).
 * A URL is no key, so it falls back too. With authorized media delivery on, an
 * image is stored under a fresh key, never under its id.
 */
export function resolveIngredientSourceKey(
  s3Key: string | null | undefined,
  ingredientId: string,
): string {
  const recorded = s3Key?.trim();
  return recorded && !HTTP_URL_PATTERN.test(recorded)
    ? recorded
    : `ingredients/images/${ingredientId}`;
}
