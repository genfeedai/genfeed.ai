import { describe, expect, it } from 'vitest';
import { ModelCategory } from '..';
import { BRAND_VISION_MODELS } from './brand-vision-models.constant';
import { UNIFIED_MODEL_CATALOG } from './model-catalog.constant';
import { canWriteText } from './model-helpers.constant';

describe('canWriteText', () => {
  const textRows = UNIFIED_MODEL_CATALOG.filter(
    (entry) => entry.category === ModelCategory.TEXT && entry.isActive,
  );

  it('refuses every image reader the catalog files under text, and nothing else', () => {
    expect(
      textRows
        .filter((entry) => !canWriteText(entry))
        .map((entry) => entry.key),
    ).toEqual(BRAND_VISION_MODELS.map((model) => model.key));
  });

  it('refuses a model of another category', () => {
    expect(canWriteText({ category: ModelCategory.EMBEDDING })).toBe(false);
  });

  it('accepts a text model with no capability tags', () => {
    expect(
      canWriteText({ capabilities: null, category: ModelCategory.TEXT }),
    ).toBe(true);
  });
});
