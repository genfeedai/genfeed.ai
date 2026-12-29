import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { getIngredientDisplayLabel } from '@genfeedai/utils/media/ingredient-type.util';

export function getStoryboardAssetLabel(
  asset: IIngredient | null | undefined,
): string | undefined {
  return getIngredientDisplayLabel(asset) || undefined;
}
