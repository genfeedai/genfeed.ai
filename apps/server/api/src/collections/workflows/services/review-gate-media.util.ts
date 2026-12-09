const MEDIA_URL_KEYS = [
  'imageUrl',
  'videoUrl',
  'audioUrl',
  'mediaUrl',
  'url',
] as const;

/**
 * The one URL a review gate shows for its media input. A gate fed by several
 * edges receives an ordered array; the preview is its first item, while the
 * approved output keeps every item (see `extractReviewMediaUrls`).
 */
export function extractReviewMediaPreview(value: unknown): string | null {
  if (typeof value === 'string') {
    return value;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const preview = extractReviewMediaPreview(item);
      if (preview) {
        return preview;
      }
    }
    return null;
  }

  if (!value || typeof value !== 'object') {
    return null;
  }

  for (const key of MEDIA_URL_KEYS) {
    const candidate = (value as Record<string, unknown>)[key];
    if (typeof candidate === 'string') {
      return candidate;
    }
  }

  return null;
}

/** Every URL of an ordered media array, in edge order; empty for one item. */
export function extractReviewMediaUrls(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item) => extractReviewMediaPreview(item))
    .filter((url): url is string => typeof url === 'string');
}
