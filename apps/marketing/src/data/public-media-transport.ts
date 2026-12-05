import type { IImage, IVideo } from '@genfeedai/contracts/interfaces';
import { Image } from '@models/ingredients/image.model';
import { Video } from '@models/ingredients/video.model';

/**
 * Public images and videos cross from the server pages to the gallery
 * components, which are Client Components. Next refuses a class instance in
 * that hop ("Only plain objects ... can be passed to Client Components"), and
 * the page answers 500, so the loaders hand over plain data and the gallery
 * rebuilds the models on its side.
 */

/** A plain, serialisable copy of the items, safe to pass to a Client Component. */
export function toPlainMedia<T>(items: readonly T[]): T[] {
  return JSON.parse(JSON.stringify(items)) as T[];
}

/**
 * `ingredientUrl` is a getter on the model, so it cannot be assigned: an
 * address that came as plain data is kept where the getter reads it from.
 */
function modelInit<T extends { ingredientUrl?: string }>(plain: T): object {
  const { ingredientUrl, ...rest } = plain;
  return ingredientUrl ? { ...rest, _ingredientUrl: ingredientUrl } : rest;
}

/** The model of an image that arrived as plain data; a model passes through. */
export function hydrateImage(image: IImage): Image {
  return image instanceof Image ? image : new Image(modelInit(image));
}

/** The model of a video that arrived as plain data; a model passes through. */
export function hydrateVideo(video: IVideo): Video {
  return video instanceof Video ? video : new Video(modelInit(video));
}
