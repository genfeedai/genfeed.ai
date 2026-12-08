const NON_SLUG_CHARS = /[^a-z0-9]+/g;
const EDGE_DASHES = /^-+|-+$/g;

/**
 * URL-safe slug for a canonical model key (for example `alibaba/happywan` ->
 * `alibaba-happywan`, `fal-ai/seedream-5.5` -> `fal-ai-seedream-5-5`).
 */
export function modelSlugFromKey(key: string): string {
  return key
    .toLowerCase()
    .replace(NON_SLUG_CHARS, '-')
    .replace(EDGE_DASHES, '');
}
