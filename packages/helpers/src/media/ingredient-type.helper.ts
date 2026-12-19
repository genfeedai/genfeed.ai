import { IngredientCategory, IngredientExtension } from '@genfeedai/contracts';
import type { IIngredient, IMetadata } from '@genfeedai/contracts/interfaces';

const LEADING_DOT_PATTERN = /^\./;

const AVATAR_IMAGE_EXTENSIONS = new Set([IngredientExtension.JPG, 'jpeg']);

const IMAGE_EXTENSIONS_BY_MIME = new Map<string, string>([
  ['image/avif', 'avif'],
  ['image/gif', 'gif'],
  ['image/heic', 'heic'],
  ['image/heif', 'heif'],
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);

const IMAGE_METADATA_EXTENSIONS = new Set<string>([
  ...IMAGE_EXTENSIONS_BY_MIME.values(),
  'jpeg',
]);

export function extensionForImageContentType(
  mimeType: string | null | undefined,
): string | undefined {
  if (typeof mimeType !== 'string') {
    return undefined;
  }

  const normalized = mimeType.split(';', 1)[0]?.trim().toLowerCase();
  if (!normalized) {
    return undefined;
  }

  return IMAGE_EXTENSIONS_BY_MIME.get(normalized);
}

function validatedImageMetadataExtension(
  ingredient: IIngredient | null | undefined,
): string | undefined {
  const extension = getNormalizedMetadataExtension(ingredient)
    ?.trim()
    .replace(LEADING_DOT_PATTERN, '');
  if (!extension || !IMAGE_METADATA_EXTENSIONS.has(extension)) {
    return undefined;
  }

  return extension;
}

function getNormalizedMetadataExtension(
  ingredient: IIngredient | null | undefined,
): string | null {
  if (!ingredient) {
    return null;
  }

  const metadata = ingredient.metadata as IMetadata | undefined;
  const extension = ingredient.metadataExtension ?? metadata?.extension;

  return typeof extension === 'string' ? extension.toLowerCase() : null;
}

export function isAvatarIngredient(
  ingredient: IIngredient | null | undefined,
): boolean {
  return ingredient?.category === IngredientCategory.AVATAR;
}

export function isAvatarSourceImageIngredient(
  ingredient: IIngredient | null | undefined,
): boolean {
  return (
    isAvatarIngredient(ingredient) &&
    AVATAR_IMAGE_EXTENSIONS.has(
      getNormalizedMetadataExtension(ingredient) ?? '',
    )
  );
}

export function isAvatarVideoIngredient(
  ingredient: IIngredient | null | undefined,
): boolean {
  return (
    isAvatarIngredient(ingredient) &&
    getNormalizedMetadataExtension(ingredient) === IngredientExtension.MP4
  );
}

export function isVideoIngredient(
  ingredient: IIngredient | null | undefined,
): boolean {
  if (!ingredient) {
    return false;
  }

  return (
    ingredient.category === IngredientCategory.VIDEO ||
    ingredient.category === IngredientCategory.VIDEO_EDIT ||
    isAvatarVideoIngredient(ingredient)
  );
}

export function isImageIngredient(
  ingredient: IIngredient | null | undefined,
): boolean {
  if (!ingredient) {
    return false;
  }

  return (
    ingredient.category === IngredientCategory.IMAGE ||
    ingredient.category === IngredientCategory.IMAGE_EDIT ||
    ingredient.category === IngredientCategory.GIF ||
    isAvatarSourceImageIngredient(ingredient)
  );
}

export function isModel3dIngredient(
  ingredient: IIngredient | null | undefined,
): boolean {
  return ingredient?.category === IngredientCategory.MODEL_3D;
}

export function getIngredientExtension(ingredient: IIngredient): string {
  if (isModel3dIngredient(ingredient)) {
    return 'glb';
  }
  if (isImageIngredient(ingredient)) {
    const imageExtension =
      extensionForImageContentType(ingredient.mimeType) ??
      validatedImageMetadataExtension(ingredient);
    if (imageExtension) {
      return imageExtension;
    }
  }
  if (isVideoIngredient(ingredient)) {
    return 'mp4';
  }
  if (ingredient.category === IngredientCategory.GIF) {
    return 'gif';
  }
  if (isImageIngredient(ingredient)) {
    return 'jpg';
  }
  if (
    ingredient.category === IngredientCategory.MUSIC ||
    ingredient.category === IngredientCategory.VOICE
  ) {
    return 'mp3';
  }
  return 'bin';
}

/** The asset's own name, or an empty string: callers supply the untitled copy. */
export function getIngredientDisplayLabel(
  ingredient: IIngredient | null | undefined,
): string {
  if (!ingredient) {
    return '';
  }

  const metadata = ingredient.metadata as IMetadata | undefined;
  return ingredient.metadataLabel?.trim() || metadata?.label?.trim() || '';
}
