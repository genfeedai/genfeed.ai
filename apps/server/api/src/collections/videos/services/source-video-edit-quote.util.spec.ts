import {
  IngredientCategory,
  IngredientStatus,
  MetadataExtension,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { describe, expect, it, vi } from 'vitest';
import { sourceVideoEditSeconds } from './source-video-edit.util';
import { quoteSourceVideoEdit } from './source-video-edit-quote.util';

const owned = { brandId: 'brand', isDeleted: false, organizationId: 'org' };
const adMetadata = {
  duration: 15,
  extension: MetadataExtension.MP4,
  height: 1280,
  size: 1_000_000,
  width: 720,
};
const rows = [
  {
    ...owned,
    category: IngredientCategory.VIDEO,
    id: 'ad',
    metadata: adMetadata,
    s3Key: 'video/ad',
  },
  {
    ...owned,
    category: IngredientCategory.IMAGE,
    id: 'creator',
    s3Key: 'image/creator',
  },
  {
    ...owned,
    brandId: 'other-brand',
    category: IngredientCategory.IMAGE,
    id: 'foreign-brand-creator',
    s3Key: 'image/foreign-brand-creator',
  },
];
const input = {
  brandId: 'brand',
  model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
  organizationId: 'org',
  prompt: 'Replace the person with the person in @image_1',
  references: ['creator'],
  sourceVideoId: 'ad',
  videoReferences: [],
};

function services() {
  return {
    estimate: {
      estimateWithSnapshot: vi
        .fn()
        .mockResolvedValue({ credits: 284, isAvailable: true }),
    },
    ingredients: {
      findOne: vi.fn(
        async ({ status: _status, ...filter }: Record<string, unknown>) => {
          const row = rows.find((candidate) =>
            Object.entries(filter).every(([key, value]) => {
              const stored = Reflect.get(candidate, key);
              return typeof value === 'object' &&
                value !== null &&
                'in' in value &&
                Array.isArray(value.in)
                ? value.in.includes(stored)
                : stored === value;
            }),
          );
          return row ? { ...row, status: IngredientStatus.GENERATED } : null;
        },
      ),
    },
  };
}

describe('source-video edit quote', () => {
  it('prices the exact edit from the stored length and size of the ad', async () => {
    const deps = services();
    await expect(
      quoteSourceVideoEdit(deps as never, input),
    ).resolves.toMatchObject({ credits: 284, isAvailable: true });
    expect(deps.estimate.estimateWithSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({
        dimensions: { height: 1280, width: 720 },
        duration: 15,
        modelKey: input.model,
        organizationId: 'org',
        outputs: 1,
        preparedVideo: {
          inputDuration: 15,
          providerInput: expect.objectContaining({
            base_video: 'ad',
            reference_images: ['creator'],
          }),
        },
      }),
    );
  });

  it.each([
    [7.4, 7],
    [7.6, 8],
  ])(
    'prices a %s second Muse edit at the %s seconds it is rendered at',
    async (stored, billed) => {
      const deps = services();
      const [ad] = rows;
      deps.ingredients.findOne.mockResolvedValueOnce({
        ...ad,
        metadata: { ...adMetadata, duration: stored },
      } as never);
      await quoteSourceVideoEdit(deps as never, {
        ...input,
        model: MODEL_KEYS.FAL_META_MUSE_VIDEO_2,
        references: [],
      });
      expect(deps.estimate.estimateWithSnapshot).toHaveBeenCalledWith(
        expect.objectContaining({ duration: billed }),
      );
    },
  );

  it.each([
    [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH, 7.4, 9, 7.4],
    [MODEL_KEYS.FAL_META_MUSE_VIDEO_2, 7.4, 9, 9],
    [MODEL_KEYS.FAL_META_MUSE_VIDEO_2, 7.4, 31, 7],
    [MODEL_KEYS.FAL_META_MUSE_VIDEO_2, 3.2, undefined, 4],
  ])(
    'renders %s from %s seconds, asked for %s, at %s seconds',
    (model, stored, requested, expected) => {
      expect(sourceVideoEditSeconds(model, stored, requested)).toBe(expected);
    },
  );

  it.each([
    ['an ad of another organization', { organizationId: 'other-org' }],
    ['an ad of another brand', { brandId: 'other-brand' }],
    ['a reference of another brand', { references: ['foreign-brand-creator'] }],
  ])('refuses %s before it prices anything', async (_label, patch) => {
    const deps = services();
    await expect(
      quoteSourceVideoEdit(deps as never, { ...input, ...patch }),
    ).rejects.toThrow('owned by this organization and brand');
    expect(deps.estimate.estimateWithSnapshot).not.toHaveBeenCalled();
  });
});
