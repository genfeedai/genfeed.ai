import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { IngredientEntity } from '@api/collections/ingredients/entities/ingredient.entity';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { PromptsService } from '@api/collections/prompts/services/prompts.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import {
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  MetadataExtension,
} from '@genfeedai/contracts';
import { BadRequestException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Test, type TestingModule } from '@nestjs/testing';

describe('SharedService', () => {
  let service: SharedService;
  let ingredientsService: Pick<
    IngredientsService,
    'create' | 'findByIds' | 'findOne' | 'patch'
  >;
  let metadataService: Pick<MetadataService, 'create' | 'patch'>;
  let promptsService: Pick<PromptsService, 'patch'>;

  const owner = {
    brandId: '550e8400-e29b-41d4-a716-446655440003',
    organizationId: '550e8400-e29b-41d4-a716-446655440002',
    userId: '550e8400-e29b-41d4-a716-446655440001',
  };
  const mockUser = {
    brandId: owner.brandId,
    organizationId: owner.organizationId,
    userId: owner.userId,
  } as unknown as User;
  const mockMetadata = { id: '550e8400-e29b-41d4-a716-446655440004' };
  const mockIngredient = {
    id: '550e8400-e29b-41d4-a716-446655440005',
    metadataId: mockMetadata.id,
    status: IngredientStatus.PROCESSING,
    version: 1,
  };

  beforeEach(async () => {
    ingredientsService = {
      create: vi.fn(),
      findByIds: vi
        .fn()
        .mockImplementation(async (ids: string[]) => ids.map((id) => ({ id }))),
      findOne: vi.fn(),
      patch: vi.fn(),
    } as unknown as typeof ingredientsService;
    metadataService = {
      create: vi.fn(),
      patch: vi.fn().mockResolvedValue(undefined),
    } as unknown as typeof metadataService;
    promptsService = {
      patch: vi.fn(),
    } as unknown as typeof promptsService;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SharedService,
        {
          provide: ModuleRef,
          useValue: {
            get: vi.fn((token) => {
              if (token === MetadataService) return metadataService;
              if (token === IngredientsService) return ingredientsService;
              if (token === PromptsService) return promptsService;
              return null;
            }),
          },
        },
      ],
    }).compile();

    service = module.get(SharedService);
    vi.mocked(metadataService.create).mockResolvedValue(mockMetadata as never);
    vi.mocked(ingredientsService.create).mockResolvedValue(
      mockIngredient as never,
    );
  });

  describe('createMediaDocuments', () => {
    it.each([true, false])(
      'retains the exact generation receipt including enhancement failure=%s',
      async (isEnhancementFailed) => {
        const generationHarness = {
          isEnhancementFailed,
          originalPrompt: '  original\n',
          enhancedPrompt: 'Final provider prompt',
          status: 'applied' as const,
          source: 'brand' as const,
          brandId: owner.brandId,
          appliedPacks: [{ id: 'core-baseline', version: '1.0.0' }],
        };
        await service.createMediaDocuments(mockUser, {
          origin: IngredientOrigin.GENERATED,
          category: IngredientCategory.IMAGE,
          generationPrompt: generationHarness.enhancedPrompt,
          generationHarness,
        });
        expect(ingredientsService.create).toHaveBeenCalledWith(
          expect.objectContaining({
            generationHarness,
            generationPrompt: 'Final provider prompt',
          }),
        );
      },
    );

    it('persists a canonical metadata and ingredient pair', async () => {
      const promptId = '550e8400-e29b-41d4-a716-446655440006';
      const sourceIds = [
        '550e8400-e29b-41d4-a716-446655440007',
        '550e8400-e29b-41d4-a716-446655440008',
      ];

      const result = await service.createMediaDocuments(mockUser, {
        origin: IngredientOrigin.GENERATED,
        category: IngredientCategory.IMAGE,
        extension: MetadataExtension.JPG,
        generationPrompt: 'A boxer in a dark arena',
        generationSeed: 42,
        model: 'black-forest-labs/flux-schnell',
        promptId,
        sourceIds,
      });

      expect(metadataService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          extension: MetadataExtension.JPG,
          label: 'A boxer in a dark arena',
          model: 'black-forest-labs/flux-schnell',
          promptId,
          seed: 42,
        }),
      );
      expect(ingredientsService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          brandId: owner.brandId,
          generationPrompt: 'A boxer in a dark arena',
          generationSeed: 42,
          metadataId: mockMetadata.id,
          modelUsed: 'black-forest-labs/flux-schnell',
          organizationId: owner.organizationId,
          origin: IngredientOrigin.GENERATED,
          promptId,
          sources: sourceIds,
          userId: owner.userId,
        }),
      );
      expect(result).toEqual({
        ingredientData: mockIngredient,
        metadataData: mockMetadata,
      });
    });

    it('persists redacted generation-brief compiler identity on the ingredient', async () => {
      await service.createMediaDocuments(mockUser, {
        origin: IngredientOrigin.GENERATED,
        category: IngredientCategory.IMAGE,
        generationSource:
          'generation-brief:v1:flux-schnell-capability@1:flux-schnell-image-compiler@1',
        providerData: {
          compilerId: 'flux-schnell-image-compiler',
          status: 'compiled',
        },
      });

      expect(ingredientsService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          generationSource:
            'generation-brief:v1:flux-schnell-capability@1:flux-schnell-image-compiler@1',
          providerData: {
            compilerId: 'flux-schnell-image-compiler',
            status: 'compiled',
          },
        }),
      );
    });

    it('persists the confirmed agent action identity on the ingredient', async () => {
      await service.createMediaDocuments(mockUser, {
        origin: IngredientOrigin.GENERATED,
        category: IngredientCategory.IMAGE,
        sourceActionId: 'generation-card-1',
      });

      expect(ingredientsService.create).toHaveBeenCalledWith(
        expect.objectContaining({ sourceActionId: 'generation-card-1' }),
      );
    });

    it('derives a compact metadata label from a multiline prompt', async () => {
      await service.createMediaDocuments(mockUser, {
        origin: IngredientOrigin.GENERATED,
        category: IngredientCategory.IMAGE,
        generationPrompt: 'SCENE:\nA boxer in a dark arena',
      });

      expect(metadataService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          extension: MetadataExtension.JPEG,
          label: 'SCENE: A boxer in a dark arena',
        }),
      );
    });

    it.each([
      ['jpg', MetadataExtension.JPG],
      ['jpeg', MetadataExtension.JPEG],
      ['png', MetadataExtension.PNG],
      ['webp', MetadataExtension.WEBP],
      ['JPG', MetadataExtension.JPG],
    ])(
      'accepts the %s filename extension case-insensitively',
      async (extension, expected) => {
        await service.createMediaDocuments(mockUser, {
          origin: IngredientOrigin.GENERATED,
          category: IngredientCategory.IMAGE,
          extension: extension as MetadataExtension,
        });

        expect(metadataService.create).toHaveBeenCalledWith(
          expect.objectContaining({ extension: expected }),
        );
      },
    );

    it('rejects an unsupported metadata extension', async () => {
      await expect(
        service.createMediaDocuments(mockUser, {
          origin: IngredientOrigin.GENERATED,
          category: IngredientCategory.IMAGE,
          extension: 'exe' as MetadataExtension,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('increments the version from the canonical parent row', async () => {
      const parentId = '550e8400-e29b-41d4-a716-446655440009';
      vi.mocked(ingredientsService.findOne).mockResolvedValue({
        id: parentId,
        version: 5,
      } as never);

      await service.createMediaDocuments(mockUser, {
        origin: IngredientOrigin.GENERATED,
        category: IngredientCategory.VIDEO,
        parentId,
      });

      expect(ingredientsService.findOne).toHaveBeenCalledWith({ id: parentId });
      expect(ingredientsService.create).toHaveBeenCalledWith(
        expect.objectContaining({ parentId, version: 6 }),
      );
    });

    it('rejects malformed canonical relation IDs before writing', async () => {
      await expect(
        service.createMediaDocuments(mockUser, {
          origin: IngredientOrigin.GENERATED,
          category: IngredientCategory.IMAGE,
          promptId: 'not-an-id',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(metadataService.create).not.toHaveBeenCalled();
      expect(ingredientsService.create).not.toHaveBeenCalled();
    });

    it('names a reference that is not an ingredient of the organization, before writing', async () => {
      const missing = '550e8400-e29b-41d4-a716-4466554400aa';
      vi.mocked(ingredientsService.findByIds).mockResolvedValue([]);

      await expect(
        service.createMediaDocuments(mockUser, {
          origin: IngredientOrigin.GENERATED,
          category: IngredientCategory.IMAGE,
          sourceIds: [missing],
        }),
      ).rejects.toThrow(`Reference media not found: ${missing}`);

      expect(ingredientsService.findByIds).toHaveBeenCalledWith(
        [missing],
        owner.organizationId,
      );
      expect(metadataService.create).not.toHaveBeenCalled();
      expect(ingredientsService.create).not.toHaveBeenCalled();
    });

    it('does not require the media owner userId to be an entity id', async () => {
      const userId = 'Ia5LDdyqVLQPVNE2oKjknCVuP2ti8LoQ';
      const signedInUser = {
        ...mockUser,
        id: userId,
        userId,
      } as unknown as User;

      await service.createMediaDocuments(signedInUser, {
        origin: IngredientOrigin.GENERATED,
        category: IngredientCategory.IMAGE,
      });

      expect(ingredientsService.create).toHaveBeenCalledWith(
        expect.objectContaining({ userId }),
      );
    });

    it('soft-deletes metadata when ingredient persistence fails', async () => {
      vi.mocked(ingredientsService.create).mockRejectedValue(
        new Error('Ingredient create failed'),
      );

      await expect(
        service.createMediaDocuments(mockUser, {
          origin: IngredientOrigin.GENERATED,
          category: IngredientCategory.IMAGE,
        }),
      ).rejects.toThrow('Ingredient create failed');

      expect(metadataService.patch).toHaveBeenCalledWith(mockMetadata.id, {
        isDeleted: true,
      });
    });
  });

  describe('origin', () => {
    it.each([
      IngredientOrigin.UPLOADED,
      IngredientOrigin.GENERATED,
      IngredientOrigin.IMPORTED,
    ])(
      'hands %s to the ingredient create for the caller to own',
      async (origin) => {
        await service.createMediaDocuments(mockUser, {
          category: IngredientCategory.IMAGE,
          origin,
        });

        expect(ingredientsService.create).toHaveBeenCalledWith(
          expect.objectContaining({ origin }),
        );
      },
    );
  });

  describe('hosted upload storage ceiling', () => {
    const overCeiling = [{ bytes: 60 * 1024 * 1024 * 1024 }];
    const underCeiling = [{ bytes: 1024 }];
    let queryRaw: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      queryRaw = vi.fn().mockResolvedValue(underCeiling);
      Object.assign(ingredientsService, { prisma: { $queryRaw: queryRaw } });
      vi.stubEnv('NODE_ENV', 'test');
      vi.stubEnv('GENFEED_CLOUD', '1');
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it('refuses an upload for an organization at the ceiling, before any record exists', async () => {
      queryRaw.mockResolvedValue(overCeiling);

      await expect(
        service.createMediaDocuments(mockUser, {
          category: IngredientCategory.VIDEO,
          origin: IngredientOrigin.UPLOADED,
        }),
      ).rejects.toMatchObject({ status: 413 });

      expect(metadataService.create).not.toHaveBeenCalled();
      expect(ingredientsService.create).not.toHaveBeenCalled();
    });

    it('admits an upload under the ceiling', async () => {
      await service.createMediaDocuments(mockUser, {
        category: IngredientCategory.VIDEO,
        origin: IngredientOrigin.UPLOADED,
      });

      expect(ingredientsService.create).toHaveBeenCalled();
    });

    it('does not count generated media against the ceiling', async () => {
      queryRaw.mockResolvedValue(overCeiling);

      await service.createMediaDocuments(mockUser, {
        category: IngredientCategory.VIDEO,
        origin: IngredientOrigin.GENERATED,
      });

      expect(queryRaw).not.toHaveBeenCalled();
      expect(ingredientsService.create).toHaveBeenCalled();
    });

    it('leaves a self-hosted install without a ceiling', async () => {
      vi.stubEnv('GENFEED_CLOUD', '0');
      queryRaw.mockResolvedValue(overCeiling);

      await service.createMediaDocuments(mockUser, {
        category: IngredientCategory.VIDEO,
        origin: IngredientOrigin.UPLOADED,
      });

      expect(queryRaw).not.toHaveBeenCalled();
      expect(ingredientsService.create).toHaveBeenCalled();
    });
  });

  describe('draft render', () => {
    it('stores the draft flag on the ingredient', async () => {
      await service.createMediaDocuments(mockUser, {
        category: IngredientCategory.VIDEO,
        isDraftRender: true,
        origin: IngredientOrigin.GENERATED,
      });

      expect(ingredientsService.create).toHaveBeenCalledWith(
        expect.objectContaining({ isDraftRender: true }),
      );
    });

    it('leaves an ordinary render unflagged', async () => {
      await service.createMediaDocuments(mockUser, {
        category: IngredientCategory.VIDEO,
        isDraftRender: false,
        origin: IngredientOrigin.GENERATED,
      });

      expect(ingredientsService.create).toHaveBeenCalledWith(
        expect.not.objectContaining({ isDraftRender: expect.anything() }),
      );
    });
  });

  describe('createMediaDocumentsInternal', () => {
    it('requires and persists explicit canonical ownership IDs', async () => {
      await service.createMediaDocumentsInternal({
        origin: IngredientOrigin.GENERATED,
        brandId: owner.brandId,
        category: IngredientCategory.VOICE,
        organizationId: owner.organizationId,
        userId: owner.userId,
      });

      expect(metadataService.create).toHaveBeenCalledWith(
        expect.objectContaining({ extension: MetadataExtension.MP3 }),
      );
      expect(ingredientsService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          ...owner,
          isDefault: false,
          metadataId: mockMetadata.id,
          status: IngredientStatus.PROCESSING,
          version: 1,
        }),
      );
    });
  });

  describe('updateDocuments', () => {
    it('completes both documents and links the prompt bidirectionally', async () => {
      const promptId = '550e8400-e29b-41d4-a716-446655440006';
      const metadata = new MetadataEntity({ id: mockMetadata.id });
      const ingredient = new IngredientEntity({ id: mockIngredient.id });

      await service.updateDocuments(
        metadata,
        ingredient,
        'https://cdn.example/media.jpg',
        ` ${promptId} `,
      );

      expect(metadataService.patch).toHaveBeenCalledWith(metadata.id, {
        promptId,
        result: 'https://cdn.example/media.jpg',
      });
      expect(ingredientsService.patch).toHaveBeenCalledWith(ingredient.id, {
        promptId,
        status: IngredientStatus.GENERATED,
      });
      expect(promptsService.patch).toHaveBeenCalledWith(promptId, {
        ingredientId: ingredient.id,
      });
    });

    it('rejects a malformed prompt ID', async () => {
      await expect(
        service.updateDocuments(
          new MetadataEntity({ id: mockMetadata.id }),
          new IngredientEntity({ id: mockIngredient.id }),
          'result',
          'not-an-id',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(metadataService.patch).not.toHaveBeenCalled();
      expect(ingredientsService.patch).not.toHaveBeenCalled();
      expect(promptsService.patch).not.toHaveBeenCalled();
    });
  });
});
