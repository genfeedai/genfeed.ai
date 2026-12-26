import { IngredientCategory } from '@genfeedai/contracts';
import { Sound } from '@models/ingredients/sound.model';
import { describe, expect, it } from 'vitest';

describe('Sound', () => {
  it('keeps the name and description it is built from', () => {
    const sound = new Sound({
      description: 'Soft waves',
      id: 'sound-1',
      label: 'Sea',
    });

    expect(sound).toMatchObject({
      category: IngredientCategory.AUDIO,
      description: 'Soft waves',
      id: 'sound-1',
      label: 'Sea',
    });
  });
});
