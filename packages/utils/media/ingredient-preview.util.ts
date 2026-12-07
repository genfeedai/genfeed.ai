import { IngredientCategory } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { EnvironmentService } from '@genfeedai/services/core/environment.service';

import { isModel3dIngredient, isVideoIngredient } from './ingredient-type.util';

/**
 * Next/Image (and <img>) cannot decode these. Feeding an mp4 into the table
 * thumbnail is what rendered the broken "Ing URI" alt text on Library list rows.
 */
const NON_RASTER_EXTENSION =
  /\.(3gp|aac|avi|flac|glb|m4a|m4v|mkv|mov|mp3|mp4|mpeg|ogg|wav|webm)(?:$|\?)/i;

export function isRasterPreviewUrl(
  url: string | null | undefined,
): url is string {
  if (!url) {
    return false;
  }

  return !NON_RASTER_EXTENSION.test(url);
}

/**
 * The generic Genfeed image the ingredient model returns in place of a poster
 * (every video without a stored thumbnail, and any item still rendering). It
 * is a stand-in, not a frame of the media.
 */
export function isPlaceholderPreviewUrl(
  url: string | null | undefined,
): boolean {
  return Boolean(
    url?.startsWith(`${EnvironmentService.assetsEndpoint}/placeholders/`),
  );
}

function prefersThumbnail(ingredient: IIngredient): boolean {
  return (
    isVideoIngredient(ingredient) ||
    ingredient.category === IngredientCategory.VIDEO_EDIT ||
    isModel3dIngredient(ingredient)
  );
}

/**
 * Poster/image URL safe to pass to next/image. Videos and 3D models prefer
 * `thumbnailUrl` and never fall back to the media file itself.
 */
export function getIngredientPreviewUrl(
  ingredient: IIngredient | null | undefined,
): string | undefined {
  if (!ingredient) {
    return undefined;
  }

  const candidates = prefersThumbnail(ingredient)
    ? [ingredient.thumbnailUrl, ingredient.ingredientUrl]
    : [ingredient.ingredientUrl, ingredient.thumbnailUrl];

  for (const candidate of candidates) {
    if (isRasterPreviewUrl(candidate)) {
      return candidate;
    }
  }

  return undefined;
}
