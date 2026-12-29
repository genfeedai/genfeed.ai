import { IngredientCategory } from '@genfeedai/contracts';

/** Library videos an edit or a translation can start from. */
export const SOURCE_VIDEO_CATEGORIES = [
  IngredientCategory.VIDEO,
  IngredientCategory.AVATAR,
] as const;

/** The storage folder of a Library video, for files without a stored key. */
export function sourceVideoStorageType(
  category: string | null | undefined,
): 'avatars' | 'videos' {
  return category === IngredientCategory.AVATAR ? 'avatars' : 'videos';
}
