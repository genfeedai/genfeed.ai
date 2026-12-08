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

const IMAGE_FILE_EXTENSION = /\.(avif|gif|jpe?g|png|svg|webp)(?:$|\?)/i;

/**
 * Whether the URL names an image file. Prod media URLs carry no extension at
 * all (`/ingredients/videos/<uuid>`), so a URL that is not a known media
 * extension is not necessarily an image: a video ingredient's file is the
 * video unless the URL says it is an image.
 */
export function hasImageFileExtension(url: string | null | undefined): boolean {
  return Boolean(url) && IMAGE_FILE_EXTENSION.test(url as string);
}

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

  // The media file of a video or 3D model is never a preview, whatever its
  // URL looks like: prod video URLs have no extension to tell them apart.
  const candidates = prefersThumbnail(ingredient)
    ? [ingredient.thumbnailUrl]
    : [ingredient.ingredientUrl, ingredient.thumbnailUrl];

  for (const candidate of candidates) {
    if (isRasterPreviewUrl(candidate)) {
      return candidate;
    }
  }

  return undefined;
}
