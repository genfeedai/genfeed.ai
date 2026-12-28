import { ModelCategory } from '@genfeedai/contracts';
import type { IModel } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import { resolveCharacterModelLimit } from './character-model-limit';

function makeModel(overrides: Partial<IModel>): IModel {
  return { key: 'model', label: 'Model', ...overrides } as IModel;
}

describe('resolveCharacterModelLimit', () => {
  it('has no limit while Auto still has to choose the model', () => {
    expect(resolveCharacterModelLimit('', [makeModel({})])).toBeUndefined();
  });

  it("uses the chosen model's own limit and name", () => {
    expect(
      resolveCharacterModelLimit('x', [
        makeModel({
          category: ModelCategory.IMAGE,
          key: 'x',
          label: 'Portrait One',
          maxOutputs: 1,
          maxReferences: 2,
        }),
      ]),
    ).toEqual({ label: 'Portrait One', maxReferences: 2 });
  });
});
