import { LibraryAutoSortService } from '@api/collections/library-auto-sort/services/library-auto-sort.service';
import {
  buildLibraryAutoSortCacheKey,
  type LibraryAutoSortActor,
} from '@api/collections/library-auto-sort/utils/library-auto-sort.util';
import { calculateReportedTextCredits } from '@api/helpers/utils/text-pricing/text-pricing.util';
import type { CacheService } from '@api/services/cache/cache.service';
import type { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import type { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { AssetScope } from '@genfeedai/contracts';
import {
  LIBRARY_AUTO_SORT_MAX_VISION_CALLS,
  type LibraryAutoSortClassification,
} from '@genfeedai/contracts/api-types/contracts';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import { testId } from '@helpers/testing/test-id.helper';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ORG = testId('org');
const BRAND = testId('brand');
const OTHER_BRAND = testId('brand', 2);
const OTHER_ORG = testId('org', 2);
const USER = testId('user');
const OTHER_USER = testId('user', 2);
const CDN = 'https://cdn.test';

interface FakeAsset {
  brandId: string;
  folderId: string | null;
  id: string;
  isDeleted: boolean;
  label: string | null;
  organizationId: string;
  personaId: string | null;
  s3Key: string | null;
  scope: AssetScope;
  thumbnailKey: string | null;
  userId: string;
}

interface FakeFolder {
  brandId: string | null;
  id: string;
  isDeleted: boolean;
  label: string;
  organizationId: string;
}

interface FakeLink {
  ingredientId: string;
  organizationId: string;
  postId: string;
  position: number;
}

interface FolderWhere {
  brandId?: string;
  id?: { in: string[] };
  ingredients?: { none: { isDeleted: boolean } };
  isDeleted?: boolean;
  OR?: Array<{ brandId: string | null; organizationId: string }>;
  organizationId: string;
}

interface IngredientWhere {
  brandId?: string;
  folderId?: string | null;
  id?: { in: string[] };
  isDeleted?: boolean;
  organizationId?: string;
  userId?: string;
}

const actor: LibraryAutoSortActor = {
  brandId: BRAND,
  editor: { brandId: BRAND, userIds: [USER] },
  organizationId: ORG,
  userId: USER,
};

function asset(index: number, overrides: Partial<FakeAsset> = {}): FakeAsset {
  return {
    brandId: BRAND,
    folderId: null,
    id: testId('asset', index),
    isDeleted: false,
    label: `image-${index}.png`,
    organizationId: ORG,
    personaId: null,
    s3Key: `ingredients/images/${index}`,
    scope: AssetScope.BRAND,
    thumbnailKey: null,
    userId: USER,
    ...overrides,
  };
}

function matchesIngredient(row: FakeAsset, where: IngredientWhere): boolean {
  return (
    (where.brandId === undefined || row.brandId === where.brandId) &&
    (where.folderId === undefined || row.folderId === where.folderId) &&
    (where.id === undefined || where.id.in.includes(row.id)) &&
    (where.isDeleted === undefined || row.isDeleted === where.isDeleted) &&
    (where.userId === undefined || row.userId === where.userId) &&
    (where.organizationId === undefined ||
      row.organizationId === where.organizationId)
  );
}

/**
 * Enough of Prisma to run the real service against seeded rows: the filters
 * the service relies on (brand, organization, unfiled, live) are applied, so
 * a missing filter shows up as a wrong move rather than a mock call shape.
 */
function createFakePrisma(state: {
  assets: FakeAsset[];
  deletedPostIds: string[];
  folders: FakeFolder[];
  links: FakeLink[];
  isAdmin: boolean;
  personaAvatars: string[];
}) {
  let folderSeq = 100;
  return {
    folder: {
      create: vi.fn(
        async (args: {
          data: { brandId: string; label: string; organizationId: string };
        }) => {
          folderSeq += 1;
          const folder: FakeFolder = {
            ...args.data,
            id: testId('folder', folderSeq),
            isDeleted: false,
          };
          state.folders.push(folder);
          return {
            brandId: folder.brandId,
            id: folder.id,
            label: folder.label,
          };
        },
      ),
      findMany: vi.fn(async (args: { where: FolderWhere }) => {
        const { where } = args;
        return state.folders
          .filter(
            (folder) =>
              folder.organizationId === where.organizationId &&
              (where.isDeleted === undefined ||
                folder.isDeleted === where.isDeleted) &&
              (where.id === undefined || where.id.in.includes(folder.id)) &&
              (where.brandId === undefined ||
                folder.brandId === where.brandId) &&
              (where.OR === undefined ||
                where.OR.some(
                  (scope) =>
                    scope.organizationId === folder.organizationId &&
                    scope.brandId === folder.brandId,
                )) &&
              (where.ingredients === undefined ||
                !state.assets.some(
                  (row) => !row.isDeleted && row.folderId === folder.id,
                )),
          )
          .map(({ brandId, id, label }) => ({ brandId, id, label }));
      }),
      updateMany: vi.fn(
        async (args: {
          data: { isDeleted: boolean };
          where: IngredientWhere;
        }) => {
          for (const folder of state.folders) {
            if (
              args.where.id?.in.includes(folder.id) &&
              folder.organizationId === args.where.organizationId
            ) {
              folder.isDeleted = args.data.isDeleted;
            }
          }
          return { count: 0 };
        },
      ),
    },
    ingredient: {
      findMany: vi.fn(async (args: { where: IngredientWhere }) =>
        state.assets
          .filter((row) => matchesIngredient(row, args.where))
          .filter(
            (row) =>
              // The candidate query hides carousel slides behind their cover.
              args.where.id !== undefined ||
              !state.links.some(
                (link) => link.ingredientId === row.id && link.position > 0,
              ),
          )
          .map((row) => ({
            brandId: row.brandId,
            id: row.id,
            metadata: { label: row.label, result: null },
            personaId: row.personaId,
            s3Key: row.s3Key,
            scope: row.scope,
            thumbnailKey: row.thumbnailKey,
            userId: row.userId,
          })),
      ),
      updateMany: vi.fn(
        async (args: {
          data: { folderId: string | null };
          where: IngredientWhere;
        }) => {
          let count = 0;
          for (const row of state.assets) {
            if (matchesIngredient(row, args.where)) {
              row.folderId = args.data.folderId;
              count += 1;
            }
          }
          return { count };
        },
      ),
    },
    member: {
      findFirst: async () => ({
        role: { key: state.isAdmin ? 'admin' : 'creator' },
      }),
    },
    persona: {
      findMany: vi.fn(async () =>
        state.personaAvatars.map((avatarIngredientId) => ({
          avatarIngredientId,
          references: [],
        })),
      ),
    },
    post: {
      findMany: vi.fn(
        async (args: { where: { id: { in: string[] }; isDeleted: boolean } }) =>
          args.where.id.in
            .filter((id) => !state.deletedPostIds.includes(id))
            .map((id) => ({ id })),
      ),
    },
    postIngredient: {
      findMany: vi.fn(
        async (args: {
          where: {
            ingredientId?: { in: string[] };
            organizationId: string;
            position: number | { gt: number };
            postId?: { in: string[] };
          };
        }) => {
          const { where } = args;
          return state.links
            .filter(
              (link) =>
                link.organizationId === where.organizationId &&
                (typeof where.position === 'number'
                  ? link.position === where.position
                  : link.position > where.position.gt) &&
                (where.ingredientId === undefined ||
                  where.ingredientId.in.includes(link.ingredientId)) &&
                (where.postId === undefined ||
                  where.postId.in.includes(link.postId)),
            )
            .map(({ ingredientId, postId }) => ({ ingredientId, postId }));
        },
      ),
    },
  };
}

function createCache() {
  const store = new Map<string, unknown>();
  return {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    invalidateByTags: vi.fn(async () => true),
    set: vi.fn(async (key: string, value: unknown) => {
      store.set(key, value);
      return true;
    }),
    store,
  };
}

const VISION_USAGE = { completion_tokens: 30, prompt_tokens: 1200 };

describe('LibraryAutoSortService', () => {
  let state: Parameters<typeof createFakePrisma>[0];
  let prisma: ReturnType<typeof createFakePrisma>;
  let cache: ReturnType<typeof createCache>;
  let completeStructured: ReturnType<typeof vi.fn>;
  let visionAnswer: LibraryAutoSortClassification;
  let service: LibraryAutoSortService;

  beforeEach(() => {
    state = {
      assets: [],
      deletedPostIds: [],
      folders: [],
      isAdmin: false,
      links: [],
      personaAvatars: [],
    };
    prisma = createFakePrisma(state);
    cache = createCache();
    visionAnswer = { confidence: 0.9, kind: 'product', reason: 'A bottle' };
    completeStructured = vi.fn(
      async (
        params: { onAttempt?: (response: { usage: unknown }) => void },
        _organizationId: string,
      ) => {
        params.onAttempt?.({ usage: VISION_USAGE });
        return visionAnswer;
      },
    );
    service = new LibraryAutoSortService(
      asPrismaService(prisma),
      cache as unknown as CacheService,
      { completeStructured } as unknown as LlmDispatcherService,
      {
        buildUrl: (key: string) => `${CDN}/${key}?signed`,
        buildUrlFromAbsolute: (url: string) => `${url}?signed`,
      } as unknown as MediaUrlService,
      asConfigService({ cdnUrl: CDN }),
      createMockLogger(),
    );
  });

  describe('suggest', () => {
    it('bills only the images the vision model reads', async () => {
      const character = asset(1);
      const screenshot = asset(2, { label: 'CleanShot 2026-12-01.png' });
      const cached = asset(3);
      const fresh = asset(4);
      state.assets.push(character, screenshot, cached, fresh);
      state.personaAvatars.push(character.id);
      cache.store.set(
        buildLibraryAutoSortCacheKey(ORG, cached.id, `${CDN}/${cached.s3Key}`),
        { confidence: 0.8, kind: 'person', reason: 'A selfie' },
      );
      const billed: number[] = [];

      const suggestion = await service.suggest(actor, (credits) =>
        billed.push(credits),
      );

      expect(completeStructured).toHaveBeenCalledTimes(1);
      const perImage = calculateReportedTextCredits(
        LLM_DEFAULTS.background,
        VISION_USAGE,
      );
      expect(perImage).toBeGreaterThan(0);
      expect(billed).toEqual([perImage]);
      expect(suggestion.creditsCharged).toBe(perImage);
      expect(suggestion.remaining).toBe(0);

      const sources = Object.fromEntries(
        suggestion.groups.flatMap((group) =>
          group.items.map((item) => [item.id, [group.kind, item.source]]),
        ),
      );
      expect(sources).toEqual({
        [cached.id]: ['person', 'cache'],
        [character.id]: ['character', 'rule'],
        [fresh.id]: ['product', 'vision'],
        [screenshot.id]: ['screenshot', 'rule'],
      });
      // The vision answer is kept, so the next click reads it for free.
      expect(
        cache.store.get(
          buildLibraryAutoSortCacheKey(ORG, fresh.id, `${CDN}/${fresh.s3Key}`),
        ),
      ).toEqual(visionAnswer);
    });

    it('caps vision calls per click and reports what is left', async () => {
      const total = LIBRARY_AUTO_SORT_MAX_VISION_CALLS + 3;
      for (let index = 1; index <= total; index += 1) {
        state.assets.push(asset(index));
      }

      const suggestion = await service.suggest(actor, () => undefined);

      expect(completeStructured).toHaveBeenCalledTimes(
        LIBRARY_AUTO_SORT_MAX_VISION_CALLS,
      );
      expect(suggestion.remaining).toBe(3);
    });

    it('leaves unsure, failed and unreadable images unsorted', async () => {
      const unsure = asset(1);
      const failing = asset(2);
      const noFile = asset(3, { s3Key: null });
      state.assets.push(unsure, failing, noFile);
      completeStructured.mockImplementation(
        async (params: { messages: Array<{ content: unknown }> }) => {
          if (JSON.stringify(params.messages).includes(failing.s3Key ?? '')) {
            throw new Error('provider down');
          }
          return { confidence: 0.3, kind: 'product', reason: 'Maybe' };
        },
      );

      const suggestion = await service.suggest(actor, () => undefined);

      expect(suggestion.groups).toEqual([]);
      expect(suggestion.unsorted.map((item) => item.id).sort()).toEqual(
        [unsure.id, failing.id, noFile.id].sort(),
      );
      expect(completeStructured).toHaveBeenCalledTimes(2);
    });

    it('offers an existing folder with the default label', async () => {
      state.assets.push(asset(1));
      state.folders.push({
        brandId: BRAND,
        id: testId('folder', 1),
        isDeleted: false,
        label: 'products',
        organizationId: ORG,
      });

      const suggestion = await service.suggest(actor, () => undefined);

      expect(suggestion.groups).toEqual([
        expect.objectContaining({
          folderId: testId('folder', 1),
          folderLabel: 'products',
          kind: 'product',
        }),
      ]);
    });
  });

  describe('apply and undo', () => {
    it('suggests and files a colleague’s shared asset for an admin only', async () => {
      const shared = asset(1, { userId: OTHER_USER });
      state.assets.push(shared);
      const group = [{ ingredientIds: [shared.id], label: 'Products' }];

      const asTeammate = await service.apply(actor, group);
      expect(asTeammate.skippedIds).toEqual([shared.id]);
      expect(shared.folderId).toBeNull();

      state.isAdmin = true;
      const asAdmin = await service.apply(actor, group);
      expect(asAdmin.moves).toHaveLength(1);
      expect(shared.folderId).not.toBeNull();
    });

    it('files only unfiled assets of the brand the member may move', async () => {
      const mine = asset(1);
      const filed = asset(2, { folderId: testId('folder', 9) });
      const otherBrand = asset(3, { brandId: OTHER_BRAND });
      const personal = asset(4, {
        scope: AssetScope.USER,
        userId: OTHER_USER,
      });
      state.assets.push(mine, filed, otherBrand, personal);

      const result = await service.apply(actor, [
        {
          ingredientIds: [mine.id, filed.id, otherBrand.id, personal.id],
          label: 'Products',
        },
      ]);

      expect(result.moves).toEqual([
        { folderId: result.createdFolderIds[0], ingredientIds: [mine.id] },
      ]);
      expect(result.skippedIds.sort()).toEqual(
        [filed.id, otherBrand.id, personal.id].sort(),
      );
      expect(mine.folderId).toBe(result.createdFolderIds[0]);
      expect(filed.folderId).toBe(testId('folder', 9));
      expect(otherBrand.folderId).toBeNull();
      expect(personal.folderId).toBeNull();
      expect(cache.invalidateByTags).toHaveBeenCalledWith(['ingredients']);
    });

    it('reuses a folder with the same label instead of creating one', async () => {
      const existing: FakeFolder = {
        brandId: BRAND,
        id: testId('folder', 1),
        isDeleted: false,
        label: 'People',
        organizationId: ORG,
      };
      state.folders.push(existing);
      state.assets.push(asset(1));

      const result = await service.apply(actor, [
        { ingredientIds: [testId('asset', 1)], label: ' people ' },
      ]);

      expect(prisma.folder.create).not.toHaveBeenCalled();
      expect(result.createdFolderIds).toEqual([]);
      expect(result.moves[0]?.folderId).toBe(existing.id);
    });

    it('refuses a folder the member cannot see', async () => {
      state.assets.push(asset(1));

      const result = await service.apply(actor, [
        { folderId: testId('folder', 42), ingredientIds: [testId('asset', 1)] },
      ]);

      expect(result.moves).toEqual([]);
      expect(result.skippedIds).toEqual([testId('asset', 1)]);
      expect(state.assets[0]?.folderId).toBeNull();
    });

    it('moves a carousel cover with its unfiled slides', async () => {
      const cover = asset(1);
      const slide = asset(2);
      const filedSlide = asset(3, { folderId: testId('folder', 9) });
      state.assets.push(cover, slide, filedSlide);
      state.links.push(
        {
          ingredientId: cover.id,
          organizationId: ORG,
          postId: 'post-1',
          position: 0,
        },
        {
          ingredientId: slide.id,
          organizationId: ORG,
          postId: 'post-1',
          position: 1,
        },
        {
          ingredientId: filedSlide.id,
          organizationId: ORG,
          postId: 'post-1',
          position: 2,
        },
      );

      const suggestion = await service.suggest(actor, () => undefined);
      expect(suggestion.groups.flatMap((group) => group.items)).toHaveLength(1);

      const result = await service.apply(actor, [
        { ingredientIds: [cover.id], label: 'Products' },
      ]);

      expect(result.moves[0]?.ingredientIds.sort()).toEqual(
        [cover.id, slide.id].sort(),
      );
      expect(slide.folderId).toBe(cover.folderId);
      expect(filedSlide.folderId).toBe(testId('folder', 9));
    });

    it('undo returns only what is still in place and drops empty new folders', async () => {
      const kept = asset(1);
      const movedAgain = asset(2);
      state.assets.push(kept, movedAgain);
      const applied = await service.apply(actor, [
        { ingredientIds: [kept.id, movedAgain.id], label: 'Products' },
      ]);
      const created = applied.createdFolderIds[0];
      // The member files one asset elsewhere before undoing.
      movedAgain.folderId = testId('folder', 7);

      const undone = await service.undo(actor, applied);

      expect(undone.restoredIds).toEqual([kept.id]);
      expect(kept.folderId).toBeNull();
      expect(movedAgain.folderId).toBe(testId('folder', 7));
      expect(undone.removedFolderIds).toEqual([created]);
      expect(state.folders.find((folder) => folder.id === created)).toEqual(
        expect.objectContaining({ isDeleted: true }),
      );
    });

    it('undo keeps a new folder that has gained other assets', async () => {
      const sorted = asset(1);
      const addedLater = asset(2);
      state.assets.push(sorted, addedLater);
      const applied = await service.apply(actor, [
        { ingredientIds: [sorted.id], label: 'Products' },
      ]);
      addedLater.folderId = applied.createdFolderIds[0] ?? null;

      const undone = await service.undo(actor, applied);

      expect(undone.restoredIds).toEqual([sorted.id]);
      expect(undone.removedFolderIds).toEqual([]);
    });
  });

  // Foreign-id coverage: every id a write DTO carries is looked up inside the
  // caller's organization and brand, so an id of another organization is
  // refused and nothing is stored (foreign-id-fields.covered.testing.ts).
  describe('ids of another organization', () => {
    const foreignFolder: FakeFolder = {
      brandId: OTHER_BRAND,
      id: testId('folder', 50),
      isDeleted: false,
      label: 'Products',
      organizationId: OTHER_ORG,
    };

    beforeEach(() => {
      state.folders.push({ ...foreignFolder });
    });

    it('refuses a folder of another organization and files nothing', async () => {
      const mine = asset(1);
      state.assets.push(mine);

      const result = await service.apply(actor, [
        { folderId: foreignFolder.id, ingredientIds: [mine.id] },
      ]);

      expect(result).toEqual({
        createdFolderIds: [],
        moves: [],
        skippedIds: [mine.id],
      });
      expect(mine.folderId).toBeNull();
      expect(prisma.folder.create).not.toHaveBeenCalled();
      expect(prisma.ingredient.updateMany).not.toHaveBeenCalled();
    });

    it('skips assets of another organization and moves none of them', async () => {
      const foreign = asset(1, {
        brandId: OTHER_BRAND,
        organizationId: OTHER_ORG,
      });
      state.assets.push(foreign);

      const result = await service.apply(actor, [
        { ingredientIds: [foreign.id], label: 'Products' },
      ]);

      expect(result).toEqual({
        createdFolderIds: [],
        moves: [],
        skippedIds: [foreign.id],
      });
      expect(foreign.folderId).toBeNull();
      expect(prisma.folder.create).not.toHaveBeenCalled();
    });

    it('undo restores nothing and deletes no folder of another organization', async () => {
      const foreign = asset(1, {
        brandId: OTHER_BRAND,
        folderId: foreignFolder.id,
        organizationId: OTHER_ORG,
      });
      const emptyForeign: FakeFolder = {
        ...foreignFolder,
        id: testId('folder', 51),
      };
      state.assets.push(foreign);
      state.folders.push(emptyForeign);

      const undone = await service.undo(actor, {
        createdFolderIds: [emptyForeign.id],
        moves: [{ folderId: foreignFolder.id, ingredientIds: [foreign.id] }],
      });

      expect(undone).toEqual({ removedFolderIds: [], restoredIds: [] });
      expect(foreign.folderId).toBe(foreignFolder.id);
      expect(
        state.folders.find((folder) => folder.id === emptyForeign.id),
      ).toEqual(expect.objectContaining({ isDeleted: false }));
      expect(prisma.ingredient.updateMany).not.toHaveBeenCalled();
      expect(prisma.folder.updateMany).not.toHaveBeenCalled();
    });
  });
});
