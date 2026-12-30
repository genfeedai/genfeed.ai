import type { StoredMedia } from '@api/services/media-urls/media-source-read.util';

/** A media lookup for specs in which every asset exists and has no stored key. */
export const findMediaWithoutKey = (
  _organizationId: string,
  ingredientId: string,
): Promise<StoredMedia> =>
  Promise.resolve({ id: ingredientId, objectKey: null });
