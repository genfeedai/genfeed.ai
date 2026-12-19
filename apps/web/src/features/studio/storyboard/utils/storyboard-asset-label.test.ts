import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { Ingredient } from '@genfeedai/models/content/ingredient.model';
import { Metadata } from '@genfeedai/models/content/metadata.model';
import { Image } from '@genfeedai/models/ingredients/image.model';
import { Video } from '@genfeedai/models/ingredients/video.model';
import { describe, expect, it } from 'vitest';
import { getStoryboardAssetLabel } from './storyboard-asset-label';

const id = 'asset-record-123';

it('keeps a supplied label that matches the start of the ID', () => {
  expect(
    getStoryboardAssetLabel({
      id,
      metadataLabel: id.slice(0, 8),
    } as IIngredient),
  ).toBe(id.slice(0, 8));
});

for (const Model of [Ingredient, Image, Video]) {
  describe(`${Model.name} Storyboard labels`, () => {
    it('has no label when metadata is missing', () => {
      const asset = new Model({ id });
      expect(getStoryboardAssetLabel(asset)).toBeUndefined();
    });
    it.each(['', '   '])('rejects a blank stored label %j', (label) => {
      expect(
        getStoryboardAssetLabel(
          new Model({ id, metadata: new Metadata({ label }) }),
        ),
      ).toBeUndefined();
    });
    it.each(['Morning coffee', id.slice(0, 8)])(
      'preserves a genuine stored label %j',
      (label) => {
        expect(
          getStoryboardAssetLabel(
            new Model({ id, metadata: new Metadata({ label }) }),
          ),
        ).toBe(label);
      },
    );
  });
}
