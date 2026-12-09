import { findPublicModelDetailBySlug } from '@api/collections/models/utils/model-public-detail.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  AssetScope,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@api/collections/models/utils/model-pricing-attention.util', () => ({
  withoutUnpriceableModels: vi.fn(async (_prisma, where) => where),
}));

function buildMockPrisma(ingredientRows: unknown[] = []) {
  const modelRow = {
    aspectRatios: ['1:1', '16:9'],
    capabilities: ['text-to-image'],
    category: 'image',
    cost: 2,
    costTier: 'low',
    defaultAspectRatio: '1:1',
    defaultDuration: null,
    description: 'Fast FLUX image model.',
    durations: [],
    endpoint: 'black-forest-labs/flux-schnell',
    hasAudioToggle: false,
    hasEndFrame: false,
    hasResolutionOptions: false,
    id: 'model-flux-schnell',
    isActive: true,
    isDefault: false,
    isHighlighted: true,
    key: 'black-forest-labs/flux-schnell',
    label: 'FLUX Schnell',
    maxOutputs: 4,
    maxReferences: null,
    pricingType: 'flat',
    provider: 'replicate',
    providerContracts: [],
    providerOffers: [],
    qualityTier: 'medium',
    recommendedFor: ['image'],
    speedTier: 'fast',
    supportsFeatures: [],
  };

  const ingredientFindMany = vi.fn().mockResolvedValue(ingredientRows);
  const prisma = {
    ingredient: {
      findMany: ingredientFindMany,
    },
    model: {
      findFirst: vi.fn().mockResolvedValue(modelRow),
      findMany: vi
        .fn()
        .mockResolvedValue([
          { id: 'model-flux-schnell', key: 'black-forest-labs/flux-schnell' },
        ]),
    },
    modelPriceObservation: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    providerRoutingSetting: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  } as unknown as PrismaService;

  return { ingredientFindMany, prisma };
}

describe('findPublicModelDetailBySlug', () => {
  it('queries strictly PUBLIC GENERATED visual sample outputs and strips internal keys', async () => {
    const createdAt = new Date('2026-12-08T12:00:00.000Z');
    const { ingredientFindMany, prisma } = buildMockPrisma([
      {
        category: IngredientCategory.IMAGE,
        cdnUrl: 'https://cdn.genfeed.test/ingredients/img-1.webp',
        createdAt,
        generationPrompt:
          'Minimalist studio product shot of a brass espresso machine',
        id: 'ing-1',
        metadata: {
          duration: null,
          height: 1024,
          model: 'black-forest-labs/flux-schnell',
          width: 1024,
        },
        modelUsed: 'black-forest-labs/flux-schnell',
        prompt: null,
        s3Key: 'ingredients/private-key.webp',
        thumbnailKey: 'ingredients/thumb-key.webp',
        thumbnailUrl: 'https://cdn.genfeed.test/ingredients/thumb-1.webp',
      },
    ]);

    const detail = await findPublicModelDetailBySlug(
      prisma,
      'black-forest-labs-flux-schnell',
    );

    expect(ingredientFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 12,
        where: expect.objectContaining({
          category: {
            in: [IngredientCategory.IMAGE, IngredientCategory.VIDEO],
          },
          isDeleted: false,
          s3Key: { not: null },
          scope: AssetScope.PUBLIC,
          status: IngredientStatus.GENERATED,
        }),
      }),
    );

    expect(detail?.sampleOutputs).toEqual([
      {
        category: 'IMAGE',
        cdnUrl: 'https://cdn.genfeed.test/ingredients/img-1.webp',
        createdAt: '2026-12-08T12:00:00.000Z',
        duration: null,
        height: 1024,
        id: 'ing-1',
        modelKey: 'black-forest-labs/flux-schnell',
        prompt: 'Minimalist studio product shot of a brass espresso machine',
        thumbnailUrl: 'https://cdn.genfeed.test/ingredients/thumb-1.webp',
        width: 1024,
      },
    ]);
    expect(detail?.sampleOutputs?.[0]).not.toHaveProperty('s3Key');
    expect(detail?.sampleOutputs?.[0]).not.toHaveProperty('thumbnailKey');
  });
});
