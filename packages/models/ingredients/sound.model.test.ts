import { IngredientCategory } from '@genfeedai/contracts';
import type { ISound } from '@genfeedai/contracts/interfaces';
import { Sound } from '@models/ingredients/sound.model';
import { describe, expect, it } from 'vitest';

describe('Sound', () => {
  it('keeps the name and description it is built from', () => {
    const data: Partial<ISound> = {
      description: 'Soft waves',
      id: 'sound-1',
      label: 'Sea',
    };

    expect(new Sound(data)).toMatchObject({
      ...data,
      category: IngredientCategory.AUDIO,
    });
  });
});
