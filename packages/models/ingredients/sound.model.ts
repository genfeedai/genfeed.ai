import { IngredientCategory } from '@genfeedai/contracts';
import type { ISound } from '@genfeedai/contracts/interfaces';
import { Ingredient } from '@models/content/ingredient.model';

export class Sound extends Ingredient implements ISound {
  public readonly category =
    IngredientCategory.AUDIO as IngredientCategory.AUDIO;

  declare public label?: string;
  declare public description?: string;
  declare public isPlatformDefault?: boolean;
  declare public sortOrder?: number;
}
