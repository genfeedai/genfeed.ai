import { IngredientStatus } from '@genfeedai/contracts';
import { Image } from '@models/ingredients/image.model';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const findPublicImagesPage = vi.fn();

vi.mock('@services/external/public.service', () => ({
  PublicService: {
    getInstance: () => ({ findPublicImagesPage }),
  },
}));

import { getCreatorWall } from './creator-loader';

describe('getCreatorWall', () => {
  beforeEach(() => {
    findPublicImagesPage.mockReset();
  });

  // A page that hands models to the gallery (a Client Component) answers 500:
  // Next refuses class instances in that hop.
  it('hands the images over as plain data, never as models', async () => {
    findPublicImagesPage.mockResolvedValue({
      items: [
        new Image({
          id: 'image-1',
          status: IngredientStatus.GENERATED,
        } as never),
      ],
      page: 1,
      total: 1,
      totalPages: 1,
    });

    const wall = await getCreatorWall('brand-1', 'images', 1, null);
    const [item] = wall.items;

    expect(item).not.toBeInstanceOf(Image);
    expect(Object.getPrototypeOf(item)).toBe(Object.prototype);
    expect(item).toMatchObject({ id: 'image-1' });
  });
});
