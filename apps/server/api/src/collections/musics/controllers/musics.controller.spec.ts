import type { FoldersService } from '@api/collections/folders/services/folders.service';
import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { toAssetManager } from '@api/collections/ingredients/utils/ingredient-manage-access.util';
import { UpdateMusicDto } from '@api/collections/musics/dto/update-music.dto';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { ForbiddenException } from '@nestjs/common';

vi.mock('@api/helpers/utils/response/response.util', () => ({
  serializeCollection: vi.fn(
    (_request: unknown, _serializer: unknown, data: unknown) => data,
  ),
  serializeSingle: vi.fn(
    (_request: unknown, _serializer: unknown, data: unknown) => data,
  ),
}));

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { MusicsController } from '@api/collections/musics/controllers/musics.controller';
import { MusicsService } from '@api/collections/musics/services/musics.service';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { MusicSerializer } from '@genfeedai/serializers';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger, type MockLogger } from '@libs/logger/logger.mock';
import type { Request } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const defaultMockId = testId('default');

function createMockMusicsService() {
  return {
    create: vi.fn(),
    findAll: vi.fn(),
    findOne: vi.fn(),
    patch: vi.fn(),
    remove: vi.fn(),
  };
}

function createMockUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 'user_test123',
    brandId: defaultMockId,
    organizationId: defaultMockId,
    userId: defaultMockId,
    ...overrides,
  };
}

describe('MusicsController', () => {
  let controller: MusicsController;
  let musicsService: ReturnType<typeof createMockMusicsService>;
  let logger: MockLogger;
  const foldersService = { findOneSelect: vi.fn() };
  const ingredientsService = {
    assertClientTags: vi.fn(),
    softDeleteOneScoped: vi.fn(),
  };
  const request = {} as Request;
  const musicId = testId('music');
  const organizationId = testId('org');
  const brandId = testId('brand');
  const userId = testId('user');
  const music = {
    brandId,
    category: 'music',
    id: musicId,
    isDeleted: false,
    organizationId,
    userId,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    musicsService = createMockMusicsService();
    logger = createMockLogger();
    controller = new MusicsController(
      logger,
      musicsService as unknown as MusicsService,
      foldersService as unknown as FoldersService,
      ingredientsService as unknown as IngredientsService,
    );
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should have constructorName set to MusicsController', () => {
    expect(controller.constructorName).toBe('MusicsController');
  });

  describe('buildFindAllQuery', () => {
    it('should build a query with default filters', () => {
      const user = createMockUser();
      const inputQuery = {};
      const query = controller.buildFindAllQuery(
        user as never,
        inputQuery as never,
      );

      expect(query).toEqual({
        orderBy: { createdAt: -1 },
        where: {
          OR: expect.arrayContaining([
            expect.objectContaining({
              brandId: defaultMockId,
              category: 'MUSIC',
              isDeleted: false,
              organizationId: defaultMockId,
              userId: defaultMockId,
            }),
            expect.objectContaining({
              category: 'MUSIC',
              isDeleted: false,
            }),
          ]),
        },
      });
    });

    it('filters every music branch by origin when asked', () => {
      const query = controller.buildFindAllQuery(
        createMockUser() as never,
        { origins: ['UPLOADED', 'IMPORTED'] } as never,
      );

      // A sibling of the OR, so it narrows the user and default branches alike.
      expect(query.where).toMatchObject({
        origin: { in: ['UPLOADED', 'IMPORTED'] },
      });
      expect(query.where.OR).toHaveLength(2);
    });

    it('adds no origin predicate when none is asked for', () => {
      const query = controller.buildFindAllQuery(
        createMockUser() as never,
        {} as never,
      );

      expect(query.where).not.toHaveProperty('origin');
    });

    it('should include user and default music branches', () => {
      const user = createMockUser();
      const inputQuery = {};
      const query = controller.buildFindAllQuery(
        user as never,
        inputQuery as never,
      );

      expect(query.where.OR).toHaveLength(2);
    });

    it('should not add a required-scope not-null filter to the default music branch', () => {
      const user = createMockUser();
      const inputQuery = {};
      const query = controller.buildFindAllQuery(
        user as never,
        inputQuery as never,
      );

      // Ingredient.isDefault is a non-nullable Boolean column — { not: null } is
      // not a valid Prisma filter shape for it and crashes with
      // PrismaClientValidationError ("Argument `not` is missing"). { equals: true }
      // is both valid and matches this branch's intent (surface default musics).
      expect(query.where.OR[1]).toMatchObject({
        isDefault: { equals: true },
      });
      expect(query.where.OR[1]).not.toHaveProperty('scope');
    });

    it('should add status filters when provided', () => {
      const user = createMockUser();
      const inputQuery = { status: 'generated' };
      const query = controller.buildFindAllQuery(
        user as never,
        inputQuery as never,
      );

      expect(query.where.OR[0]).toMatchObject({ status: 'generated' });
      expect(query.where.OR[1]).toMatchObject({ status: 'generated' });
    });

    it('should apply custom sort when specified', () => {
      const user = createMockUser();
      const inputQuery = { sort: 'createdAt' };
      const query = controller.buildFindAllQuery(
        user as never,
        inputQuery as never,
      );

      expect(query.orderBy).toEqual({ createdAt: -1 });
    });

    it('should default to createdAt desc sort', () => {
      const user = createMockUser();
      const inputQuery = {};
      const query = controller.buildFindAllQuery(
        user as never,
        inputQuery as never,
      );

      expect(query.orderBy).toEqual({ createdAt: -1 });
    });

    it('should filter by canonical brand ID when provided', () => {
      const brandId = testId('brand', 2);
      const user = createMockUser();
      const inputQuery = { brandId };
      const query = controller.buildFindAllQuery(
        user as never,
        inputQuery as never,
      );

      expect(query.where.OR[0]).toMatchObject({ brandId });
      expect(query.where.OR[1]).toMatchObject({ brandId });
    });

    it('applies search, format, and provider filters through metadata', () => {
      const query = controller.buildFindAllQuery(
        createMockUser() as never,
        {
          format: 'mp3',
          provider: 'replicate',
          search: 'ambient',
        } as never,
      );

      for (const branch of query.where.OR) {
        expect(branch).toMatchObject({
          metadata: {
            is: {
              extension: 'mp3',
              externalProvider: 'replicate',
              OR: [
                {
                  label: { contains: 'ambient', mode: 'insensitive' },
                },
                {
                  description: {
                    contains: 'ambient',
                    mode: 'insensitive',
                  },
                },
              ],
            },
          },
        });
      }
    });
  });

  describe('asset lifecycle contract', () => {
    const user = createMockUser({
      brandId,
      organizationId,
      userId,
    }) as User;

    it('lists tenant-owned music and serializes the collection', async () => {
      const collection = { docs: [music], totalDocs: 1 };
      musicsService.findAll.mockResolvedValue(collection);

      await controller.findAll(request, user, {} as never);

      expect(musicsService.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            OR: expect.arrayContaining([
              expect.objectContaining({
                brandId,
                category: 'MUSIC',
                isDeleted: false,
                organizationId,
                userId,
              }),
            ]),
          },
        }),
        expect.any(Object),
      );
      expect(serializeCollection).toHaveBeenCalledWith(
        request,
        MusicSerializer,
        collection,
      );
    });

    it('tenant-scopes a single music lookup and uses the music serializer', async () => {
      musicsService.findOne.mockResolvedValue(music);

      await controller.findOne(request, user, musicId);

      expect(musicsService.findOne).toHaveBeenCalledWith(
        {
          id: musicId,
          OR: [{ organizationId }, { isDefault: true, organizationId: null }],
          category: 'MUSIC',
          isDeleted: false,
        },
        expect.any(Array),
      );
      expect(serializeSingle).toHaveBeenCalledWith(
        request,
        MusicSerializer,
        music,
      );
    });

    it('updates only music owned by the canonical caller', async () => {
      const updatedMusic = { ...music, isDeleted: true };
      musicsService.findOne.mockResolvedValue(music);
      musicsService.patch.mockResolvedValue(updatedMusic);

      await controller.patch(request, user, musicId, { isDeleted: true });

      expect(musicsService.findOne).toHaveBeenCalledWith({ id: musicId }, []);
      expect(musicsService.patch).toHaveBeenCalledWith(
        musicId,
        { isDeleted: true },
        expect.any(Array),
      );
      expect(serializeSingle).toHaveBeenCalledWith(
        request,
        MusicSerializer,
        updatedMusic,
      );
    });

    it('never writes relation or ownership ids sent in the body', async () => {
      musicsService.findOne.mockResolvedValue(music);
      musicsService.patch.mockResolvedValue(music);
      const foreignId = testId('metadata', 2);
      const body = await new ValidationPipe().transform(
        {
          agentStrategyId: foreignId,
          bookmarkId: foreignId,
          brandId: foreignId,
          isDeleted: true,
          metadataId: foreignId,
          organizationId: foreignId,
          parentId: foreignId,
          personaId: foreignId,
          promptId: foreignId,
          sourceActionId: foreignId,
          sources: [foreignId],
          trainingId: foreignId,
          userId: foreignId,
          workflowExecutionId: foreignId,
        },
        { metatype: UpdateMusicDto, type: 'body' },
      );

      await controller.patch(request, user, musicId, body as UpdateMusicDto);

      expect(musicsService.patch.mock.calls[0]?.[1]).toEqual({
        isDeleted: true,
      });
    });

    it('rejects a folder outside the caller organization or brand', async () => {
      musicsService.findOne.mockResolvedValue(music);
      const folderId = testId('folder', 2);

      const otherBrandFolder = {
        brandId: testId('brand', 2),
        organizationId,
      };
      for (const folder of [null, otherBrandFolder]) {
        foldersService.findOneSelect.mockResolvedValue(folder);

        await expect(
          controller.patch(request, user, musicId, { folderId }),
        ).rejects.toThrow();
      }
      expect(foldersService.findOneSelect).toHaveBeenCalledWith(
        { id: folderId, isDeleted: false, organizationId },
        { brandId: true, isDeleted: true, organizationId: true },
      );
      expect(musicsService.patch).not.toHaveBeenCalled();
    });

    it('files music into a shared folder or one of the caller brand', async () => {
      musicsService.findOne.mockResolvedValue(music);
      musicsService.patch.mockResolvedValue(music);
      const folderId = testId('folder', 2);

      for (const folderBrandId of [null, brandId]) {
        foldersService.findOneSelect.mockResolvedValue({
          brandId: folderBrandId,
          organizationId,
        });

        await controller.patch(request, user, musicId, { folderId });
      }

      expect(musicsService.patch.mock.calls.map((call) => call[1])).toEqual([
        { folderId },
        { folderId },
      ]);
    });

    it('rejects tags the asset brand cannot use', async () => {
      musicsService.findOne.mockResolvedValue(music);
      ingredientsService.assertClientTags.mockRejectedValue(
        new ForbiddenException(),
      );
      const tags = [testId('tag', 2)];

      await expect(
        controller.patch(request, user, musicId, { tags }),
      ).rejects.toThrow(ForbiddenException);
      expect(ingredientsService.assertClientTags).toHaveBeenCalledWith(
        tags,
        organizationId,
        brandId,
      );
      expect(musicsService.patch).not.toHaveBeenCalled();
    });

    it('soft-deletes music the caller may manage', async () => {
      musicsService.findOne.mockResolvedValue(music);
      ingredientsService.softDeleteOneScoped.mockResolvedValue({
        ...music,
        isDeleted: true,
      });

      await controller.remove(request, user, musicId);

      expect(musicsService.findOne).toHaveBeenCalledWith({
        id: musicId,
        OR: [{ organizationId }, { isDefault: true, organizationId: null }],
        category: 'MUSIC',
        isDeleted: false,
      });
      expect(ingredientsService.softDeleteOneScoped).toHaveBeenCalledWith({
        editor: toAssetManager(user),
        id: music.id,
        organizationId,
      });
      expect(serializeSingle).toHaveBeenCalledWith(
        request,
        MusicSerializer,
        expect.objectContaining({ id: music.id, isDeleted: true }),
      );
    });

    it('answers not found when the caller may not manage the track', async () => {
      musicsService.findOne.mockResolvedValue({
        ...music,
        userId: testId('user', 2),
      });
      ingredientsService.softDeleteOneScoped.mockResolvedValue(null);

      await expect(controller.remove(request, user, musicId)).rejects.toThrow();
      expect(serializeSingle).not.toHaveBeenCalled();
    });
  });
});
