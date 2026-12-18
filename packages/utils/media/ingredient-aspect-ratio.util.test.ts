import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { resolveIngredientAspectRatio } from '@genfeedai/utils/media/ingredient-aspect-ratio.util';
import { describe, expect, it } from 'vitest';

function buildIngredient(fields: Record<string, unknown>): IIngredient {
  return { id: 'ingredient-1', ...fields } as unknown as IIngredient;
}

describe('resolveIngredientAspectRatio', () => {
  it('prefers the measured metadata over the record', () => {
    expect(
      resolveIngredientAspectRatio(
        buildIngredient({
          height: 1,
          metadata: { height: 1080, width: 1920 },
          width: 1,
        }),
      ),
    ).toBe('1920 / 1080');
  });

  it('uses metadata passed by the caller, then falls back to the record', () => {
    const ingredient = buildIngredient({ height: 1920, width: 1080 });

    expect(
      resolveIngredientAspectRatio(ingredient, {
        height: 720,
        width: 1280,
      } as IIngredient['metadata']),
    ).toBe('1280 / 720');
    expect(resolveIngredientAspectRatio(ingredient, null)).toBe('1080 / 1920');
  });

  it('normalizes a stored ratio and rejects an unusable one', () => {
    expect(
      resolveIngredientAspectRatio(buildIngredient({ aspectRatio: '16:9' })),
    ).toBe('16 / 9');
    expect(
      resolveIngredientAspectRatio(buildIngredient({ aspectRatio: 'auto' })),
    ).toBeUndefined();
    expect(resolveIngredientAspectRatio(buildIngredient({}))).toBeUndefined();
  });
});
