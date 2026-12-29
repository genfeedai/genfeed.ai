vi.mock('@api/helpers/utils/response/response.util', () => ({
  returnNotFound: vi.fn(),
  serializeCollection: vi.fn((_req, _serializer, data) => ({ data })),
  serializeSingle: vi.fn((_req, _serializer, data) => ({ data })),
}));

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { IngredientsController } from '@api/collections/ingredients/controllers/ingredients.controller';
import type { IngredientsQueryDto } from '@api/collections/ingredients/dto/ingredients-query.dto';
import { IngredientCharacterFilterService } from '@api/collections/ingredients/services/ingredient-character-filter.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { buildVisibleMediaFilter } from '@api/collections/ingredients/utils/media-sharing.util';
import { encodeKeysetCursor } from '@api/helpers/utils/keyset-cursor/keyset-cursor.util';
import {
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  LibraryShelf,
  TagMatchMode,
} from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { ForbiddenException, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import type { Request } from 'express';

const brandId = testId('brand');
const organizationId = testId('org');
const userId = testId('user');
// Storyboard sketch stills belong to the storyboard layout, never the Library.
const STORYBOARD_STILL_EXCLUSION = {
  OR: [
    { sourceActionId: null },
    { NOT: { sourceActionId: { startsWith: 'storyboard-still-' } } },
  ],
};

/** Flatten the `AND` array the controller builds so branches can be asserted. */
function andBranches(aggregate: unknown): Record<string, unknown>[] {
  const where = (aggregate as { where: { AND: Record<string, unknown>[] } })
    .where;
  return where.AND;
}

function findBranchWith(
  aggregate: unknown,
  key: string,
): Record<string, unknown> | undefined {
  return andBranches(aggregate).find((branch) => key in branch);
}

/** A colleague's private media never becomes a tile. */
const VISIBLE_TO_MEMBER = buildVisibleMediaFilter({ id: 'user_123', userId });

describe('IngredientsController — Library axes', () => {
  const mockUser: User = {
    id: 'user_123',
    brandId,
    organizationId,
    userId,
  };
  const mockRequest = { originalUrl: '/api/ingredients', query: {} } as Request;

  const ingredientsService = {
    findAll: vi.fn().mockResolvedValue({ docs: [] }),
    findAllByKeyset: vi.fn().mockResolvedValue({
      docs: [],
      hasMore: false,
      limit: 30,
      nextCursor: null,
    }),
    findByIds: vi.fn().mockResolvedValue([]),
    getLibrarySummary: vi.fn().mockResolvedValue({
      byCategory: {},
      byShelf: {},
      starredCount: 0,
      storageBytes: 0,
      total: 0,
      trashedCount: 0,
    }),
  };

  const characterFilter = {
    buildFilter: vi.fn().mockResolvedValue({}),
  };

  const brandAccess = {
    assert: vi.fn(),
    resolve: vi.fn().mockResolvedValue({ brandIds: undefined }),
  };

  const controller = new IngredientsController(
    ingredientsService as unknown as IngredientsService,
    {} as never,
    {} as never,
    { ingredientsEndpoint: 'https://cdn.genfeed.ai/ingredients' } as never,
    { buildUrlFromAbsolute: (url: string) => url } as never,
    undefined,
    characterFilter as unknown as IngredientCharacterFilterService,
    brandAccess as unknown as BrandAccessService,
  );

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('route metadata', () => {
    it('exposes the unified list on the collection root', () => {
      expect(
        Reflect.getMetadata(
          PATH_METADATA,
          IngredientsController.prototype.findAll,
        ),
      ).toBe('/');
      expect(
        Reflect.getMetadata(
          METHOD_METADATA,
          IngredientsController.prototype.findAll,
        ),
      ).toBe(RequestMethod.GET);
    });

    it('exposes the sidebar summary on its own path', () => {
      expect(
        Reflect.getMetadata(
          PATH_METADATA,
          IngredientsController.prototype.getSummary,
        ),
      ).toBe('summary');
      expect(
        Reflect.getMetadata(
          METHOD_METADATA,
          IngredientsController.prototype.getSummary,
        ),
      ).toBe(RequestMethod.GET);
    });
  });

  describe('findAll — keyset paging', () => {
    it('pages by cursor without the offset query when asked and the order allows it', async () => {
      const cursor = encodeKeysetCursor({
        direction: -1,
        field: 'createdAt',
        id: 'ing_9',
        value: '2026-10-15T10:00:00.000Z',
      });

      await controller.findAll(
        mockRequest,
        {
          cursor,
          limit: 30,
          paging: 'cursor',
          sort: 'createdAt: -1',
        } as IngredientsQueryDto,
        mockUser,
      );

      expect(ingredientsService.findAll).not.toHaveBeenCalled();
      const [aggregate, options] =
        ingredientsService.findAllByKeyset.mock.calls[0];
      expect(andBranches(aggregate)).toContainEqual({ organizationId });
      expect(andBranches(aggregate)).toContainEqual({ brandId });
      expect(options).toEqual({
        cursor: {
          direction: -1,
          field: 'createdAt',
          id: 'ing_9',
          value: '2026-10-15T10:00:00.000Z',
        },
        limit: 30,
        sort: { direction: -1, field: 'createdAt' },
      });
    });

    it('falls back to page numbers for orders a cursor cannot express', async () => {
      await controller.findAll(
        mockRequest,
        { paging: 'cursor', sort: 'label: 1' } as IngredientsQueryDto,
        mockUser,
      );

      expect(ingredientsService.findAllByKeyset).not.toHaveBeenCalled();
      expect(ingredientsService.findAll).toHaveBeenCalledTimes(1);
    });

    it('keeps page-number pagination when cursor paging is not requested', async () => {
      await controller.findAll(
        mockRequest,
        { sort: 'createdAt: -1' } as IngredientsQueryDto,
        mockUser,
      );

      expect(ingredientsService.findAllByKeyset).not.toHaveBeenCalled();
      expect(ingredientsService.findAll).toHaveBeenCalledTimes(1);
    });
  });

  describe('findAll', () => {
    it.each([1, -1])(
      'sorts asset names through metadata while preserving scope and pagination (%s)',
      async (direction) => {
        await controller.findAll(
          mockRequest,
          {
            sort: `label: ${direction}`,
            page: 2,
            limit: 10,
          } as IngredientsQueryDto,
          mockUser,
        );

        const [aggregate, options] = ingredientsService.findAll.mock.calls[0];
        expect(aggregate.orderBy).toEqual([{ metadata: { label: direction } }]);
        expect(andBranches(aggregate)).toContainEqual({ organizationId });
        expect(andBranches(aggregate)).toContainEqual({ brandId });
        expect(aggregate.where.isDeleted).toBe(false);
        expect(options).toMatchObject({ page: 2, limit: 10 });
      },
    );

    it.each([
      [undefined, [{ createdAt: -1 }]],
      ['createdAt: 1', [{ createdAt: 1 }]],
      ['updatedAt: -1', [{ updatedAt: -1 }]],
      [
        'label: 1, createdAt: -1',
        [{ metadata: { label: 1 } }, { createdAt: -1 }],
      ],
    ])(
      'retains default and compound sort precedence (%s)',
      async (sort, orderBy) => {
        await controller.findAll(
          mockRequest,
          { sort } as IngredientsQueryDto,
          mockUser,
        );
        expect(ingredientsService.findAll.mock.calls[0][0].orderBy).toEqual(
          orderBy,
        );
      },
    );

    it('always scopes the query to the authenticated organization', async () => {
      await controller.findAll(
        mockRequest,
        {} as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(andBranches(aggregate)).toContainEqual({ organizationId });
    });

    it('rejects a brand the member may not access', async () => {
      brandAccess.assert.mockRejectedValueOnce(new ForbiddenException());

      await expect(
        controller.findAll(
          mockRequest,
          { brandId: testId('brand', 2) } as IngredientsQueryDto,
          mockUser,
        ),
      ).rejects.toMatchObject({ status: 403 });

      expect(ingredientsService.findAll).not.toHaveBeenCalled();
    });

    it('allows a superadmin brand override inside the tenant query', async () => {
      const otherBrandId = testId('brand', 2);

      await controller.findAll(
        mockRequest,
        { brandId: otherBrandId } as IngredientsQueryDto,
        { ...mockUser, isSuperAdmin: true },
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(andBranches(aggregate)).toContainEqual({ brandId: otherBrandId });
      expect(andBranches(aggregate)).toContainEqual({ organizationId });
    });

    it('spans every brand in the organization when allBrands is set', async () => {
      await controller.findAll(
        mockRequest,
        { allBrands: true } as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(andBranches(aggregate)).toContainEqual({ organizationId });
      expect(andBranches(aggregate).some((branch) => 'brandId' in branch)).toBe(
        false,
      );
    });

    it('drops the organization bound for a superadmin listing every organization', async () => {
      await controller.findAll(
        mockRequest,
        { allOrganizations: true } as IngredientsQueryDto,
        { ...mockUser, isSuperAdmin: true },
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(
        andBranches(aggregate).some((branch) => 'organizationId' in branch),
      ).toBe(false);
      expect(andBranches(aggregate).some((branch) => 'brandId' in branch)).toBe(
        false,
      );
      expect(aggregate.where.isDeleted).toBe(false);
    });

    it('keeps the organization bound when a superadmin narrows to one organization', async () => {
      const otherOrganizationId = testId('org', 2);

      await controller.findAll(
        mockRequest,
        {
          allOrganizations: true,
          organizationId: otherOrganizationId,
        } as IngredientsQueryDto,
        { ...mockUser, isSuperAdmin: true },
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(andBranches(aggregate)).toContainEqual({
        organizationId: otherOrganizationId,
      });
    });

    it('refuses allOrganizations for anyone who is not a superadmin', async () => {
      await expect(
        controller.findAll(
          mockRequest,
          { allOrganizations: true } as IngredientsQueryDto,
          mockUser,
        ),
      ).rejects.toMatchObject({ status: 403 });

      expect(ingredientsService.findAll).not.toHaveBeenCalled();
    });

    it('limits allBrands to the brands a restricted member is assigned to', async () => {
      const assigned = [brandId, testId('brand', 2)];
      brandAccess.resolve.mockResolvedValueOnce({ brandIds: assigned });

      await controller.findAll(
        mockRequest,
        { allBrands: true } as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(andBranches(aggregate)).toContainEqual({
        OR: [{ brandId: { in: assigned } }, { brandId: null }],
      });
      expect(brandAccess.resolve).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId, userId }),
      );
    });

    it('passes API-key identity to the brand access check', async () => {
      await controller.findAll(
        mockRequest,
        { allBrands: true } as IngredientsQueryDto,
        { ...mockUser, apiKeyId: 'key_1', isApiKey: true, scopes: ['read'] },
      );

      expect(brandAccess.resolve).toHaveBeenCalledWith({
        apiKeyId: 'key_1',
        isApiKey: true,
        organizationId,
        scopes: ['read'],
        userId,
      });
    });

    it('lists no brand for a member with no assigned brands', async () => {
      brandAccess.resolve.mockResolvedValueOnce({ brandIds: [] });

      await controller.findAll(
        mockRequest,
        { allBrands: true } as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(andBranches(aggregate)).toContainEqual({
        OR: [{ brandId: { in: [] } }, { brandId: null }],
      });
    });

    it('lets a superadmin span every brand without a membership lookup', async () => {
      await controller.findAll(
        mockRequest,
        { allBrands: true } as IngredientsQueryDto,
        { ...mockUser, isSuperAdmin: true },
      );

      expect(brandAccess.resolve).not.toHaveBeenCalled();
    });

    it('fails closed when allBrands cannot be authorized', async () => {
      const unwired = new IngredientsController(
        ingredientsService as unknown as IngredientsService,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );

      await expect(
        unwired.findAll(
          mockRequest,
          { allBrands: true } as IngredientsQueryDto,
          mockUser,
        ),
      ).rejects.toMatchObject({ status: 403 });
      expect(ingredientsService.findAll).not.toHaveBeenCalled();
    });

    it('still narrows allBrands to an explicit brand', async () => {
      await controller.findAll(
        mockRequest,
        { allBrands: true, brandId } as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(andBranches(aggregate)).toContainEqual({ brandId });
    });

    it('filters the type axis on the multi-select `categories` field', async () => {
      await controller.findAll(
        mockRequest,
        {
          categories: [IngredientCategory.IMAGE, IngredientCategory.VIDEO],
        } as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(findBranchWith(aggregate, 'category')).toEqual({
        category: { in: ['IMAGE', 'VIDEO'] },
      });
    });

    it('filters the origin axis alongside type, shelf and folder', async () => {
      await controller.findAll(
        mockRequest,
        {
          categories: [IngredientCategory.IMAGE],
          origins: [IngredientOrigin.UPLOADED, IngredientOrigin.IMPORTED],
          shelf: LibraryShelf.APPROVED,
        } as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(findBranchWith(aggregate, 'origin')).toEqual({
        origin: { in: ['UPLOADED', 'IMPORTED'] },
      });
      // The other axes still apply: origin narrows, it does not replace.
      expect(findBranchWith(aggregate, 'category')).toEqual({
        category: { in: ['IMAGE'] },
      });
    });

    it('narrows to the resolved characters beside the other axes', async () => {
      const characterId = testId('character');
      characterFilter.buildFilter.mockResolvedValueOnce({
        personaId: { in: [characterId] },
      });

      await controller.findAll(
        mockRequest,
        {
          categories: [IngredientCategory.IMAGE],
          characters: [characterId],
          origins: [IngredientOrigin.GENERATED],
        } as IngredientsQueryDto,
        mockUser,
      );

      expect(characterFilter.buildFilter).toHaveBeenCalledWith({
        brandId,
        characterIds: [characterId],
        organizationId,
      });
      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(findBranchWith(aggregate, 'personaId')).toEqual({
        personaId: { in: [characterId] },
      });
      expect(findBranchWith(aggregate, 'origin')).toEqual({
        origin: { in: ['GENERATED'] },
      });
      expect(findBranchWith(aggregate, 'category')).toEqual({
        category: { in: ['IMAGE'] },
      });
      // Tenant scope is never traded for the character filter.
      expect(andBranches(aggregate)).toContainEqual({ organizationId });
    });

    it('filters by any of the tags by default, beside the other axes', async () => {
      const [first, second] = [testId('tag', 1), testId('tag', 2)];

      await controller.findAll(
        mockRequest,
        {
          categories: [IngredientCategory.IMAGE],
          origins: [IngredientOrigin.GENERATED],
          tags: [first, second],
        } as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(findBranchWith(aggregate, 'tags')).toEqual({
        tags: { some: { id: { in: [first, second] }, isDeleted: false } },
      });
      expect(findBranchWith(aggregate, 'origin')).toEqual({
        origin: { in: ['GENERATED'] },
      });
      expect(findBranchWith(aggregate, 'category')).toEqual({
        category: { in: ['IMAGE'] },
      });
      expect(andBranches(aggregate)).toContainEqual({ organizationId });
    });

    it('requires every tag in all mode', async () => {
      const [first, second] = [testId('tag', 1), testId('tag', 2)];

      await controller.findAll(
        mockRequest,
        {
          tagMatch: TagMatchMode.ALL,
          tags: [first, second],
        } as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(findBranchWith(aggregate, 'AND')).toEqual({
        AND: [
          { tags: { some: { id: first, isDeleted: false } } },
          { tags: { some: { id: second, isDeleted: false } } },
        ],
      });
    });

    it('adds no tag predicate and still loads each row’s live tags', async () => {
      await controller.findAll(
        mockRequest,
        {} as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(findBranchWith(aggregate, 'tags')).toBeUndefined();
      expect(aggregate.include).toMatchObject({
        metadata: true,
        prompt: true,
        tags: { where: { isDeleted: false } },
      });
    });

    it('lists no assets when every requested character is unavailable', async () => {
      characterFilter.buildFilter.mockResolvedValueOnce({
        personaId: { in: [] },
      });

      await controller.findAll(
        mockRequest,
        { characters: [testId('character')] } as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(findBranchWith(aggregate, 'personaId')).toEqual({
        personaId: { in: [] },
      });
    });

    it('fails closed when the character resolver is not wired', async () => {
      const unwired = new IngredientsController(
        ingredientsService as unknown as IngredientsService,
        {} as never,
        {} as never,
        { ingredientsEndpoint: 'https://cdn.genfeed.ai/ingredients' } as never,
        { buildUrlFromAbsolute: (url: string) => url } as never,
      );

      await unwired.findAll(
        mockRequest,
        { characters: [testId('character')] } as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(findBranchWith(aggregate, 'personaId')).toEqual({
        personaId: { in: [] },
      });
    });

    it('adds no character predicate or lookup when none was asked for', async () => {
      await controller.findAll(
        mockRequest,
        {} as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(andBranches(aggregate).some((b) => 'personaId' in b)).toBe(false);
      expect(characterFilter.buildFilter).not.toHaveBeenCalled();
    });

    it('adds no origin predicate when none was asked for', async () => {
      await controller.findAll(
        mockRequest,
        {} as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(andBranches(aggregate).some((b) => 'origin' in b)).toBe(false);
    });

    it('falls back to the single `category` field when no multi-select is given', async () => {
      await controller.findAll(
        mockRequest,
        { category: IngredientCategory.GIF } as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(findBranchWith(aggregate, 'category')).toEqual({
        category: 'GIF',
      });
    });

    it('lets the shelf own the status axis so Archived is not ANDed away', async () => {
      await controller.findAll(
        mockRequest,
        { shelf: LibraryShelf.ARCHIVED } as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      const statusBranches = andBranches(aggregate).filter(
        (branch) => 'status' in branch,
      );
      expect(statusBranches).toEqual([
        {
          status: IngredientStatus.ARCHIVED,
        },
      ]);
    });

    it('applies the default status window when no shelf is selected', async () => {
      await controller.findAll(
        mockRequest,
        {} as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      const status = findBranchWith(aggregate, 'status') as {
        status: { in: IngredientStatus[] };
      };
      expect(status.status.in).toContain(IngredientStatus.GENERATED);
      expect(status.status.in).not.toContain(IngredientStatus.ARCHIVED);
    });

    it('composes the folder axis alongside shelf and type', async () => {
      const folderId = testId('folder');
      await controller.findAll(
        mockRequest,
        {
          categories: [IngredientCategory.IMAGE],
          folderId,
          shelf: LibraryShelf.GENERATING,
        } as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(findBranchWith(aggregate, 'category')).toEqual({
        category: { in: ['IMAGE'] },
      });
      expect(findBranchWith(aggregate, 'status')).toEqual({
        status: IngredientStatus.PROCESSING,
      });
      expect(findBranchWith(aggregate, 'folderId')).toBeDefined();
    });

    it('keeps `isDeleted` at the top level so the Trash place is reachable', async () => {
      await controller.findAll(
        mockRequest,
        { isDeleted: true } as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      const where = (aggregate as { where: Record<string, unknown> }).where;
      expect(where.isDeleted).toBe(true);
      expect(
        andBranches(aggregate).some((branch) => 'isDeleted' in branch),
      ).toBe(false);
      expect(findBranchWith(aggregate, 'status')).toBeUndefined();
    });

    it('hides items whose files the 30-day trash purge deleted', async () => {
      await controller.findAll(
        mockRequest,
        { isDeleted: true } as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      const where = (aggregate as { where: Record<string, unknown> }).where;
      expect(where.storagePurgedAt).toBeNull();
    });

    it('keeps an explicit status filter on the Trash place', async () => {
      await controller.findAll(
        mockRequest,
        {
          isDeleted: true,
          status: [IngredientStatus.FAILED],
        } as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(findBranchWith(aggregate, 'status')).toEqual({
        status: { in: [IngredientStatus.FAILED] },
      });
    });

    it('narrows to starred assets for the Starred place', async () => {
      await controller.findAll(
        mockRequest,
        { isFavorite: true } as IngredientsQueryDto,
        mockUser,
      );

      const [aggregate] = ingredientsService.findAll.mock.calls[0];
      expect(andBranches(aggregate)).toContainEqual({ isFavorite: true });
    });
  });

  describe('private media of colleagues', () => {
    const list = async (
      query: Partial<IngredientsQueryDto>,
      user = mockUser,
    ) => {
      await controller.findAll(mockRequest, query as IngredientsQueryDto, user);
      return andBranches(ingredientsService.findAll.mock.calls[0]?.[0]);
    };

    it('leaves it out of a member’s Library', async () => {
      await expect(list({})).resolves.toContainEqual(VISIBLE_TO_MEMBER);
    });

    it('keeps it in the platform admin’s view of every organization', async () => {
      await expect(
        list({ allOrganizations: true }, { ...mockUser, isSuperAdmin: true }),
      ).resolves.not.toContainEqual(VISIBLE_TO_MEMBER);
    });
  });

  describe('getSummary', () => {
    it("delegates with the caller's organization and brand scope", async () => {
      await controller.getSummary(
        mockRequest,
        {} as IngredientsQueryDto,
        mockUser,
      );

      expect(ingredientsService.getLibrarySummary).toHaveBeenCalledWith(
        organizationId,
        { AND: [STORYBOARD_STILL_EXCLUSION, VISIBLE_TO_MEMBER], brandId },
      );
    });

    it('counts assigned brands and unbranded assets for a restricted member under allBrands', async () => {
      brandAccess.resolve.mockResolvedValueOnce({ brandIds: [brandId] });

      await controller.getSummary(
        mockRequest,
        { allBrands: true } as IngredientsQueryDto,
        mockUser,
      );

      expect(ingredientsService.getLibrarySummary).toHaveBeenCalledWith(
        organizationId,
        {
          AND: [STORYBOARD_STILL_EXCLUSION, VISIBLE_TO_MEMBER],
          OR: [{ brandId: { in: [brandId] } }, { brandId: null }],
        },
      );
    });

    it('counts every brand in the organization when allBrands is set', async () => {
      await controller.getSummary(
        mockRequest,
        { allBrands: true } as IngredientsQueryDto,
        mockUser,
      );

      expect(ingredientsService.getLibrarySummary).toHaveBeenCalledWith(
        organizationId,
        { AND: [STORYBOARD_STILL_EXCLUSION, VISIBLE_TO_MEMBER] },
      );
    });

    it('rejects an explicit foreign-brand override for a member', async () => {
      brandAccess.assert.mockRejectedValueOnce(new ForbiddenException());
      const otherBrandId = testId('brand', 2);

      await expect(
        controller.getSummary(
          mockRequest,
          { brandId: otherBrandId } as IngredientsQueryDto,
          mockUser,
        ),
      ).rejects.toMatchObject({ status: 403 });

      expect(ingredientsService.getLibrarySummary).not.toHaveBeenCalled();
    });

    it('allows a superadmin explicit brand override', async () => {
      const otherBrandId = testId('brand', 2);

      await controller.getSummary(
        mockRequest,
        { brandId: otherBrandId } as IngredientsQueryDto,
        { ...mockUser, isSuperAdmin: true },
      );

      expect(ingredientsService.getLibrarySummary).toHaveBeenCalledWith(
        organizationId,
        {
          AND: [STORYBOARD_STILL_EXCLUSION, VISIBLE_TO_MEMBER],
          brandId: otherBrandId,
        },
      );
    });
  });

  describe('getBatch', () => {
    it('normalizes an s3Key-only asset to its canonical public CDN URL', async () => {
      ingredientsService.findByIds.mockResolvedValue([
        {
          cdnUrl: null,
          id: 'image-queued',
          s3Key: 'ingredients/images/image-queued.png',
        },
      ]);

      await expect(
        controller.getBatch(mockRequest, 'image-queued', mockUser),
      ).resolves.toEqual({
        data: {
          docs: [
            expect.objectContaining({
              cdnUrl:
                'https://cdn.genfeed.ai/ingredients/images/image-queued.png',
              id: 'image-queued',
            }),
          ],
        },
      });
    });

    it('routes the resolved media URL through the signing service', async () => {
      const signingController = new IngredientsController(
        ingredientsService as unknown as IngredientsService,
        {} as never,
        {} as never,
        { ingredientsEndpoint: 'https://cdn.genfeed.ai/ingredients' } as never,
        {
          buildUrlFromAbsolute: (url: string) => `${url}?Signature=signed`,
        } as never,
      );
      ingredientsService.findByIds.mockResolvedValue([
        {
          cdnUrl: null,
          id: 'image-signed',
          s3Key: 'ingredients/images/image-signed.png',
        },
      ]);

      await expect(
        signingController.getBatch(mockRequest, 'image-signed', mockUser),
      ).resolves.toEqual({
        data: {
          docs: [
            expect.objectContaining({
              cdnUrl:
                'https://cdn.genfeed.ai/ingredients/images/image-signed.png?Signature=signed',
              id: 'image-signed',
            }),
          ],
        },
      });
    });

    it('leaves an ingredient without any media URL unchanged', async () => {
      ingredientsService.findByIds.mockResolvedValue([
        { cdnUrl: null, id: 'image-empty', s3Key: null },
      ]);

      await expect(
        controller.getBatch(mockRequest, 'image-empty', mockUser),
      ).resolves.toEqual({
        data: {
          docs: [expect.objectContaining({ cdnUrl: null, id: 'image-empty' })],
        },
      });
    });

    describe('assets of another organization', () => {
      const otherOrgAsset = {
        cdnUrl: null,
        id: 'image-other-org',
        s3Key: 'ingredients/images/image-other-org.png',
      };

      it('returns them to a platform admin refreshing admin previews', async () => {
        ingredientsService.findByIds.mockResolvedValue([]);
        ingredientsService.findAll.mockResolvedValue({ docs: [otherOrgAsset] });

        await expect(
          controller.getBatch(mockRequest, 'image-other-org', {
            ...mockUser,
            isSuperAdmin: true,
          }),
        ).resolves.toEqual({
          data: {
            docs: [
              expect.objectContaining({
                cdnUrl:
                  'https://cdn.genfeed.ai/ingredients/images/image-other-org.png',
                id: 'image-other-org',
              }),
            ],
          },
        });
      });

      it('keeps the request-organization assets next to the other-organization ones', async () => {
        ingredientsService.findByIds.mockResolvedValue([
          {
            cdnUrl: null,
            id: 'image-own',
            s3Key: 'ingredients/images/image-own.png',
          },
        ]);
        ingredientsService.findAll.mockResolvedValue({ docs: [otherOrgAsset] });

        await expect(
          controller.getBatch(mockRequest, 'image-own,image-other-org', {
            ...mockUser,
            isSuperAdmin: true,
          }),
        ).resolves.toEqual({
          data: {
            docs: [
              expect.objectContaining({ id: 'image-own' }),
              expect.objectContaining({ id: 'image-other-org' }),
            ],
          },
        });
      });

      it('never returns them to an ordinary member', async () => {
        ingredientsService.findByIds.mockResolvedValue([]);
        ingredientsService.findAll.mockResolvedValue({ docs: [otherOrgAsset] });

        await expect(
          controller.getBatch(mockRequest, 'image-other-org', mockUser),
        ).resolves.toEqual({ data: { docs: [] } });
      });
    });
  });
});
