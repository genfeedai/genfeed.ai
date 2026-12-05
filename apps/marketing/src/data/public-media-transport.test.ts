import { IngredientStatus } from '@genfeedai/contracts';
import type { IImage } from '@genfeedai/contracts/interfaces';
import { Image } from '@models/ingredients/image.model';
import { Video } from '@models/ingredients/video.model';
import { describe, expect, it } from 'vitest';
import {
  hydrateImage,
  hydrateVideo,
  toPlainMedia,
} from './public-media-transport';

const RAW = {
  brand: 'brand-1',
  id: 'image-1',
  mediaDelivery: { state: 'READY', url: 'https://cdn.genfeed.ai/image-1.jpg' },
  metadata: { height: 2048, label: 'A public image', width: 2048 },
  status: IngredientStatus.GENERATED,
} as unknown as IImage;

/** Next only lets plain objects, arrays and primitives cross to a Client Component. */
function isPlainTree(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.every(isPlainTree);
  }
  if (value !== null && typeof value === 'object') {
    return (
      Object.getPrototypeOf(value) === Object.prototype &&
      Object.values(value).every(isPlainTree)
    );
  }
  return true;
}

describe('public media transport', () => {
  it('turns models into plain data a Client Component accepts', () => {
    const models = [new Image(RAW)];

    expect(isPlainTree(models)).toBe(false);
    expect(isPlainTree(toPlainMedia(models))).toBe(true);
  });

  it('rebuilds an image with the same address and metadata', () => {
    const [plain] = toPlainMedia([new Image(RAW)]);
    const image = hydrateImage(plain as IImage);

    expect(image).toBeInstanceOf(Image);
    expect(image.ingredientUrl).toBe('https://cdn.genfeed.ai/image-1.jpg');
    expect(image.metadataWidth).toBe(2048);
    expect(image.id).toBe('image-1');
  });

  it('rebuilds a video, and passes a model through unchanged', () => {
    const video = new Video({ id: 'video-1' } as never);

    expect(hydrateVideo(video)).toBe(video);
    expect(hydrateVideo(toPlainMedia([video])[0] as never)).toBeInstanceOf(
      Video,
    );
  });
});
