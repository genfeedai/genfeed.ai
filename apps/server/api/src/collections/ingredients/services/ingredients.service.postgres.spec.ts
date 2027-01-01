import { randomUUID } from 'node:crypto';
import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import {
  acceptanceDatabaseUrl,
  openAcceptanceDatabase,
  silentLogger,
} from '@api/collections/outliers/services/breakout-acceptance.world.fixture';
import { PersonaReferencesService } from '@api/collections/personas/services/persona-references.service';
import { CacheService } from '@api/services/cache/cache.service';
import {
  ActionOrigin,
  AssetScope,
  FleetReviewStatus,
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  LibraryAssetSort,
  LibraryShelf,
  MemberRole,
  MetadataExtension,
} from '@genfeedai/contracts';
import {
  GenerationEntryAttribution,
  GenerationEntryChannel,
} from '@genfeedai/contracts/interfaces/content/generation-entry.interface';
import type { Prisma } from '@genfeedai/prisma';
import { createMediaUrlExtension } from '@libs/prisma/media-url.extension';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import {
  crossOrgUnsafe,
  runWithTenantContext,
} from '@libs/prisma/tenant-context';
import { createTenantGuardExtension } from '@libs/prisma/tenant-guard.extension';
import type { ModuleRef } from '@nestjs/core';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
vi.setConfig({ testTimeout: 60_000 });

const connectionString = acceptanceDatabaseUrl();

type Owner = { brandId: string; organizationId: string; userId: string };
type Seed = Partial<Prisma.IngredientUncheckedCreateInput> & { label?: string };

/** What the Library, generation workers and bulk actions leave in PostgreSQL. */
describe.skipIf(!connectionString)('IngredientsService (PostgreSQL)', () => {
  const { close, db, prisma } = openAcceptanceDatabase(connectionString ?? '');
  afterAll(close);

  /** The organization and asset ids whose characters were mirrored again. */
  let resynced: Array<{ ids: readonly string[]; organizationId: string }>;
  let resyncError: Error | undefined;
  /** The stored status of the watched asset each time the cache was cleared. */
  let cleared: Array<{ status: string | undefined; tags: string[] }>;
  let cacheError: Error | undefined;
  let watchedId: string;
  const providers = new Map<unknown, unknown>([
    [
      CacheService,
      {
        invalidateByTags: async (tags: string[]) => {
          if (cacheError) throw cacheError;
          const row = await db.ingredient.findUnique({
            where: { id: watchedId },
          });
          cleared.push({ status: row?.status, tags });
          return 1;
        },
      },
    ],
    [
      PersonaReferencesService,
      {
        resyncForIngredients: async (
          organizationId: string,
          ids: readonly string[],
        ) => {
          if (resyncError) throw resyncError;
          resynced.push({ ids, organizationId });
        },
      },
    ],
  ]);
  const moduleRef = {
    get: (token: unknown) => {
      const provider = providers.get(token);
      if (!provider) throw new Error('Provider is not part of this test');
      return provider;
    },
  } as unknown as ModuleRef;
  /** Runs without a request, as a worker does. */
  const worker = new IngredientsService(prisma, silentLogger, moduleRef);
  /** Runs behind the cloud guard that refuses a query without its tenant. */
  const guarded = new IngredientsService(
    asPrismaService(
      db.$extends(
        createTenantGuardExtension({
          isCloud: true,
          tenantModelNames: new Set(['Ingredient']),
        }),
      ),
    ),
    silentLogger,
    moduleRef,
  );

  let owner: Owner;
  let otherOwner: Owner;

  const inRequest = <T>(run: () => Promise<T>): Promise<T> =>
    runWithTenantContext({ organizationId: owner.organizationId }, run);

  async function seedBrand(organizationId: string, userId: string) {
    const brand = await db.brand.create({
      data: {
        label: 'Library brand',
        organizationId,
        slug: `brand-${randomUUID()}`,
        userId,
      },
    });
    return brand.id;
  }

  async function seedOwner(): Promise<Owner> {
    const userId = `Library_${randomUUID()}`;
    await db.user.create({ data: { handle: userId, id: userId } });
    const { id: organizationId } = await db.organization.create({
      data: {
        billingAccount: { create: {} },
        label: 'Library org',
        slug: `org-${randomUUID()}`,
        user: { connect: { id: userId } },
      },
    });
    const brandId = await seedBrand(organizationId, userId);
    return { brandId, organizationId, userId };
  }

  async function seedAsset({ label, ...data }: Seed = {}): Promise<string> {
    const metadataId = label
      ? (
          await db.metadata.create({
            data: { extension: MetadataExtension.JPG, label },
          })
        ).id
      : undefined;
    const row = await db.ingredient.create({
      data: {
        ...owner,
        category: IngredientCategory.IMAGE,
        metadataId,
        status: IngredientStatus.GENERATED,
        ...data,
      },
    });
    return row.id;
  }

  const seedTag = async (label: string) =>
    (
      await db.tag.create({
        data: { label, organizationId: owner.organizationId },
      })
    ).id;

  const read = (id: string) =>
    db.ingredient.findUniqueOrThrow({
      include: {
        sources: { select: { id: true } },
        tags: { select: { id: true } },
      },
      where: { id },
    });

  const providerDataOf = async (id: string) => (await read(id)).providerData;

  beforeEach(async () => {
    resynced = [];
    resyncError = undefined;
    cleared = [];
    cacheError = undefined;
    watchedId = '';
    owner = await seedOwner();
    otherOwner = await seedOwner();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('create', () => {
    it.each([
      IngredientOrigin.UPLOADED,
      IngredientOrigin.GENERATED,
      IngredientOrigin.IMPORTED,
    ])('stores an asset with the origin %s', async (origin) => {
      const { id } = await worker.create({
        ...owner,
        category: IngredientCategory.IMAGE_EDIT,
        origin,
        status: IngredientStatus.PROCESSING,
      });

      expect(await read(id)).toMatchObject({
        ...owner,
        category: 'IMAGE_EDIT',
        origin,
        status: 'PROCESSING',
      });
    });

    it('stores how an asset was generated and what it was made from', async () => {
      const sourceId = await seedAsset();

      const { id } = await worker.create({
        ...owner,
        category: IngredientCategory.IMAGE,
        generationPrompt: 'A boxer in a dark arena',
        generationSeed: 42,
        modelUsed: 'black-forest-labs/flux-schnell',
        origin: IngredientOrigin.GENERATED,
        sources: [sourceId],
      });

      expect(await read(id)).toMatchObject({
        generationPrompt: 'A boxer in a dark arena',
        generationSeed: 42,
        modelUsed: 'black-forest-labs/flux-schnell',
        sources: [{ id: sourceId }],
      });
    });

    it('shares new media with its brand unless someone chose otherwise', async () => {
      const create = async (
        input: Partial<Parameters<typeof worker.create>[0]> = {},
      ) => {
        const { id } = await worker.create({
          ...owner,
          category: IngredientCategory.IMAGE,
          origin: IngredientOrigin.GENERATED,
          ...input,
        });
        return (await read(id)).scope;
      };

      await expect(create()).resolves.toBe(AssetScope.BRAND);
      await expect(create({ scope: AssetScope.USER })).resolves.toBe(
        AssetScope.USER,
      );
      // Voices are personal, and media without a brand has nobody to share with.
      await expect(
        create({ category: IngredientCategory.VOICE }),
      ).resolves.toBe(AssetScope.USER);
      await expect(create({ brandId: undefined })).resolves.toBe(
        AssetScope.USER,
      );
    });

    it('keeps a new version of a private asset private', async () => {
      const versionOf = async (scope: AssetScope) => {
        const { id } = await worker.create({
          ...owner,
          category: IngredientCategory.IMAGE,
          origin: IngredientOrigin.GENERATED,
          parentId: await seedAsset({ scope }),
        });
        return (await read(id)).scope;
      };

      await expect(versionOf(AssetScope.USER)).resolves.toBe(AssetScope.USER);
      await expect(versionOf(AssetScope.BRAND)).resolves.toBe(AssetScope.BRAND);
    });

    it('stores nothing when its brand does not exist', async () => {
      await expect(
        worker.create({
          ...owner,
          brandId: 'missing',
          category: IngredientCategory.IMAGE,
          origin: IngredientOrigin.GENERATED,
        }),
      ).rejects.toThrow();

      await expect(
        db.ingredient.count({
          where: { organizationId: owner.organizationId },
        }),
      ).resolves.toBe(0);
    });
  });

  describe('generation entry', () => {
    const mcp = {
      attribution: GenerationEntryAttribution.SERVER_VERIFIED,
      channel: GenerationEntryChannel.MCP,
    };
    const web = {
      attribution: GenerationEntryAttribution.CLIENT_REPORTED,
      channel: GenerationEntryChannel.WEB,
    };

    it('keeps where a generation started, not what the caller claims', async () => {
      const { id } = await runWithActionOrigin(
        { generationEntry: mcp, origin: ActionOrigin.MCP },
        () =>
          worker.create({
            ...owner,
            category: IngredientCategory.IMAGE,
            origin: IngredientOrigin.GENERATED,
            providerData: {
              compiler: 'v1',
              generationEntry: { channel: 'spoof' },
            },
            status: IngredientStatus.PROCESSING,
          }),
      );
      expect(await providerDataOf(id)).toEqual({
        compiler: 'v1',
        generationEntry: mcp,
      });

      await worker.patch(id, { providerData: { completed: true } });
      expect(await providerDataOf(id)).toEqual({
        completed: true,
        generationEntry: mcp,
      });
    });

    it('drops a claimed entry from an upload', async () => {
      const { id } = await worker.create({
        ...owner,
        category: IngredientCategory.IMAGE,
        origin: IngredientOrigin.UPLOADED,
        providerData: { generationEntry: web, source: 'camera' },
        status: IngredientStatus.UPLOADED,
      });

      expect(await providerDataOf(id)).toEqual({ source: 'camera' });
    });

    it('keeps the entry of each asset in a bulk replacement', async () => {
      const fromWeb = await seedAsset({
        providerData: { generationEntry: web },
      });
      const fromMcp = await seedAsset({
        providerData: { generationEntry: mcp },
      });
      const legacy = await seedAsset({ providerData: {} });
      const foreign = await seedAsset({ ...otherOwner, providerData: {} });

      const result = await inRequest(() =>
        guarded.patchAll(
          {
            id: { in: [fromWeb, fromMcp, legacy, foreign] },
            organizationId: owner.organizationId,
          },
          { providerData: { completed: true, generationEntry: mcp } },
        ),
      );

      expect(result).toEqual({ modifiedCount: 3 });
      expect(await providerDataOf(fromWeb)).toEqual({
        completed: true,
        generationEntry: web,
      });
      expect(await providerDataOf(fromMcp)).toEqual({
        completed: true,
        generationEntry: mcp,
      });
      expect(await providerDataOf(legacy)).toEqual({ completed: true });
      expect(await providerDataOf(foreign)).toEqual({});
    });
  });

  describe('patch', () => {
    it('clears the cached Library only after a rejection is stored', async () => {
      watchedId = await seedAsset();

      await worker.patch(watchedId, { status: IngredientStatus.REJECTED });

      expect(cleared).toEqual([
        { status: 'REJECTED', tags: ['ingredients', 'images', 'videos'] },
      ]);
    });

    it('keeps a stored rejection when the cache is down', async () => {
      cacheError = new Error('redis unavailable');
      const id = await seedAsset();

      await expect(
        worker.patch(id, { status: IngredientStatus.REJECTED }),
      ).resolves.toMatchObject({ id });
      expect((await read(id)).status).toBe('REJECTED');
    });

    it('leaves the asset and the cache alone when the write fails', async () => {
      watchedId = await seedAsset();

      await expect(
        worker.patch(watchedId, {
          folderId: 'missing',
          status: IngredientStatus.REJECTED,
        }),
      ).rejects.toThrow();

      expect((await read(watchedId)).status).toBe('GENERATED');
      expect(cleared).toEqual([]);
    });

    it.each([
      [IngredientStatus.VALIDATED, FleetReviewStatus.APPROVED],
      [IngredientStatus.REJECTED, FleetReviewStatus.REJECTED],
    ])('moves a pending review along with %s', async (status, reviewStatus) => {
      const inReview = await seedAsset({
        reviewStatus: FleetReviewStatus.PENDING,
      });
      const notReviewed = await seedAsset();

      await worker.patch(inReview, { status });
      await worker.patch(notReviewed, { status });

      expect(await read(inReview)).toMatchObject({ reviewStatus, status });
      expect(await read(notReviewed)).toMatchObject({
        reviewStatus: null,
        status,
      });
    });

    it('changes the category but never the origin', async () => {
      const id = await seedAsset({ origin: IngredientOrigin.UPLOADED });

      await worker.patch(id, {
        category: IngredientCategory.IMAGE_EDIT,
        origin: IngredientOrigin.IMPORTED,
      } as Parameters<IngredientsService['patch']>[1]);

      expect(await read(id)).toMatchObject({
        category: 'IMAGE_EDIT',
        origin: 'UPLOADED',
      });
    });

    // The database stamps GENERATED itself, so an upload shows this service does.
    it('stamps when a generation finished, once (#11704)', async () => {
      const id = await seedAsset({ status: IngredientStatus.PROCESSING });

      await worker.patch(id, { status: IngredientStatus.UPLOADED });
      const finishedAt = (await read(id)).generationCompletedAt;
      expect(finishedAt).toBeInstanceOf(Date);

      await worker.patch(id, { status: IngredientStatus.UPLOADED });
      expect((await read(id)).generationCompletedAt).toEqual(finishedAt);
    });

    it('replaces, keeps and clears sources and tags', async () => {
      const id = await seedAsset();
      const [oldTag, tag] = [await seedTag('old'), await seedTag('new')];
      const [oldSource, source] = [await seedAsset(), await seedAsset()];
      await worker.patch(id, { sources: [oldSource], tags: [oldTag] });

      await worker.patch(id, { sources: [source, source], tags: [tag, tag] });
      const replaced = { sources: [{ id: source }], tags: [{ id: tag }] };
      expect(await read(id)).toMatchObject(replaced);

      await worker.patch(id, { isFavorite: true });
      expect(await read(id)).toMatchObject({ ...replaced, isFavorite: true });

      await worker.patch(id, { sources: [], tags: [] });
      expect(await read(id)).toMatchObject({ sources: [], tags: [] });
    });
  });

  describe('patchAll', () => {
    it('reports only the rows it changed when another worker takes one first', async () => {
      const [won, lost] = [
        await seedAsset({ status: IngredientStatus.PROCESSING }),
        await seedAsset({ status: IngredientStatus.PROCESSING }),
      ];
      const findAll = worker.findAll.bind(worker);
      vi.spyOn(worker, 'findAll').mockImplementationOnce(async (...args) => {
        const candidates = await findAll(...args);
        await db.ingredient.update({
          data: { status: IngredientStatus.GENERATED },
          where: { id: lost },
        });
        return candidates;
      });

      const result = await worker.patchAll(
        { id: { in: [won, lost] }, status: IngredientStatus.PROCESSING },
        { status: IngredientStatus.FAILED },
        { returnIds: true },
      );

      expect(result).toEqual({ modifiedCount: 1, modifiedIds: [won] });
      expect((await read(won)).status).toBe('FAILED');
      expect((await read(lost)).status).toBe('GENERATED');
    });

    it('refuses sources and tags and writes nothing', async () => {
      const id = await seedAsset();

      await expect(
        worker.patchAll(
          { id },
          { status: IngredientStatus.FAILED, tags: [await seedTag('tag')] },
        ),
      ).rejects.toThrow(
        'Bulk ingredient updates do not support sources or tags',
      );
      expect(await read(id)).toMatchObject({ status: 'GENERATED', tags: [] });
    });

    it('writes the brand column and ignores a brand relation', async () => {
      const id = await seedAsset({ brandId: null });

      await worker.patchAll(
        { id },
        {
          brand: 'ignored',
          brandId: owner.brandId,
          status: IngredientStatus.PROCESSING,
        },
      );

      expect(await read(id)).toMatchObject({
        brandId: owner.brandId,
        status: 'PROCESSING',
      });
    });

    it('stamps when a generation finished only as it leaves processing (#11704)', async () => {
      const running = await seedAsset({ status: IngredientStatus.PROCESSING });
      const finished = await seedAsset({ status: IngredientStatus.UPLOADED });

      for (const [id, status] of [
        [running, IngredientStatus.PROCESSING],
        [finished, IngredientStatus.UPLOADED],
      ] as const)
        await worker.patchAll(
          { id, status },
          { status: IngredientStatus.UPLOADED },
        );

      expect(await read(running)).toMatchObject({
        generationCompletedAt: expect.any(Date),
        status: 'UPLOADED',
      });
      expect((await read(finished)).generationCompletedAt).toBeNull();
    });

    it('leaves trashed assets alone', async () => {
      const id = await seedAsset({ isDeleted: true });

      await expect(
        worker.patchAll({ id }, { status: IngredientStatus.FAILED }),
      ).resolves.toEqual({ modifiedCount: 0 });
      expect((await read(id)).status).toBe('GENERATED');
    });
  });

  describe('inside a request', () => {
    it('patches and trashes an asset of its own organization', async () => {
      const id = await seedAsset();

      await inRequest(() =>
        guarded.patch(id, { status: IngredientStatus.PROCESSING }),
      );
      expect((await read(id)).status).toBe('PROCESSING');

      await inRequest(() => guarded.remove(id));
      expect((await read(id)).isDeleted).toBe(true);
    });

    it("cannot patch or trash another organization's asset", async () => {
      const id = await seedAsset(otherOwner);

      await expect(
        inRequest(() =>
          guarded.patch(id, { status: IngredientStatus.PROCESSING }),
        ),
      ).rejects.toThrow('Ingredient');
      await expect(inRequest(() => guarded.remove(id))).resolves.toBeNull();

      expect(await read(id)).toMatchObject({
        isDeleted: false,
        status: 'GENERATED',
      });
    });

    it('trashes by id for a worker and for an explicit cross-organization call', async () => {
      const [first, second] = [
        await seedAsset(otherOwner),
        await seedAsset(otherOwner),
      ];

      await worker.remove(first);
      await inRequest(() =>
        crossOrgUnsafe(async () => await guarded.remove(second)),
      );

      expect((await read(first)).isDeleted).toBe(true);
      expect((await read(second)).isDeleted).toBe(true);
    });

    it.each([true, false])(
      'bulk-writes only the assets of its user (returnIds=%s)',
      async (returnIds) => {
        const mine = await seedAsset();
        const colleagues = await seedAsset({ userId: otherOwner.userId });

        const result = await inRequest(() =>
          guarded.patchAll(
            {
              id: { in: [mine, colleagues] },
              organizationId: owner.organizationId,
              userId: owner.userId,
            },
            { status: IngredientStatus.FAILED },
            { returnIds },
          ),
        );

        expect(result).toEqual({
          modifiedCount: 1,
          ...(returnIds ? { modifiedIds: [mine] } : {}),
        });
        expect((await read(mine)).status).toBe('FAILED');
        expect((await read(colleagues)).status).toBe('GENERATED');
      },
    );

    it('never writes a platform asset that belongs to no organization', async () => {
      const mine = await seedAsset();
      const platform = await seedAsset({ brandId: null, organizationId: null });

      const result = await inRequest(() =>
        worker.patchAll(
          { id: { in: [mine, platform] } },
          { status: IngredientStatus.PROCESSING },
        ),
      );

      expect(result).toEqual({ modifiedCount: 1 });
      expect((await read(platform)).status).toBe('GENERATED');
    });
  });

  describe('trash and restore', () => {
    const editor = () => ({
      brandId: owner.brandId,
      userIds: [owner.userId],
    });
    const joinAsAdmin = async () => {
      // Roles are shared reference rows: upserted, never deleted.
      const role = await db.role.upsert({
        create: { key: MemberRole.ADMIN, label: 'Admin' },
        update: {},
        where: { key: MemberRole.ADMIN },
      });
      await db.member.create({
        data: {
          currentBrandId: owner.brandId,
          isActive: true,
          organizationId: owner.organizationId,
          roleId: role.id,
          roleKey: MemberRole.ADMIN,
          userId: owner.userId,
        },
      });
    };
    const bulk = (ids: string[]) => ({
      editor: editor(),
      ids,
      organizationId: owner.organizationId,
    });

    /** One asset per way the editor may or may not reach it. */
    async function seedAccessCases(state: Seed = {}) {
      const userId = otherOwner.userId;
      const otherBrandId = await seedBrand(owner.organizationId, owner.userId);
      return {
        brand: await seedAsset({ ...state, scope: AssetScope.BRAND, userId }),
        foreign: await seedAsset({ ...state, ...otherOwner }),
        mine: await seedAsset(state),
        otherBrand: await seedAsset({
          ...state,
          brandId: otherBrandId,
          scope: AssetScope.BRAND,
          userId,
        }),
        personal: await seedAsset({ ...state, userId }),
        public: await seedAsset({
          ...state,
          brandId: null,
          scope: AssetScope.PUBLIC,
          userId,
        }),
        shared: await seedAsset({
          ...state,
          scope: AssetScope.ORGANIZATION,
          userId,
        }),
      };
    }

    it('leaves what colleagues share to them when the member is no admin', async () => {
      const cases = await seedAccessCases();
      const colleagues = [cases.shared, cases.brand, cases.public];

      await expect(
        inRequest(() =>
          guarded.bulkSoftDeleteScoped(bulk([cases.mine, ...colleagues])),
        ),
      ).resolves.toEqual({ deleted: [cases.mine], failed: colleagues });
      for (const id of colleagues)
        expect((await read(id)).isDeleted).toBe(false);
    });

    it('trashes only the live assets an admin may manage and reports the rest', async () => {
      await joinAsAdmin();
      const cases = await seedAccessCases();
      const trashed = await seedAsset({ isDeleted: true });
      const editable = [cases.mine, cases.shared, cases.brand, cases.public];
      const refused = [
        cases.personal,
        cases.otherBrand,
        cases.foreign,
        trashed,
        'missing',
      ];

      const result = await inRequest(() =>
        guarded.bulkSoftDeleteScoped(bulk([...editable, ...refused])),
      );

      expect(result).toEqual({ deleted: editable, failed: refused });
      for (const id of editable) expect((await read(id)).isDeleted).toBe(true);
      for (const id of [cases.personal, cases.otherBrand, cases.foreign])
        expect((await read(id)).isDeleted).toBe(false);
      expect(resynced).toHaveLength(1);
      expect(resynced[0]?.organizationId).toBe(owner.organizationId);
      expect(new Set(resynced[0]?.ids)).toEqual(new Set(editable));
    });

    it('restores only trashed assets whose files still exist', async () => {
      const cases = await seedAccessCases({ isDeleted: true });
      const purged = await seedAsset({
        isDeleted: true,
        storagePurgedAt: new Date(),
      });
      const live = await seedAsset();
      const refused = [cases.otherBrand, cases.foreign, purged, live];

      const result = await inRequest(() =>
        guarded.bulkRestoreScoped(bulk([cases.mine, ...refused])),
      );

      expect(result).toEqual({ failed: refused, restored: [cases.mine] });
      expect((await read(cases.mine)).isDeleted).toBe(false);
      for (const id of [cases.otherBrand, cases.foreign, purged])
        expect((await read(id)).isDeleted).toBe(true);
    });

    it('answers for every requested id, repeated or none', async () => {
      const id = await seedAsset();

      await expect(worker.bulkSoftDeleteScoped(bulk([]))).resolves.toEqual({
        deleted: [],
        failed: [],
      });
      await expect(
        worker.bulkSoftDeleteScoped(bulk([id, id])),
      ).resolves.toEqual({ deleted: [id, id], failed: [] });
      expect(resynced).toEqual([
        { ids: [id], organizationId: owner.organizationId },
      ]);
    });

    it('trashes one asset the editor may edit and refuses the others', async () => {
      const cases = await seedAccessCases();
      const trash = (id: string) =>
        inRequest(() =>
          guarded.softDeleteOneScoped({
            editor: editor(),
            id,
            organizationId: owner.organizationId,
          }),
        );

      for (const id of [
        cases.personal,
        cases.otherBrand,
        cases.foreign,
        'missing',
        '',
      ])
        await expect(trash(id)).resolves.toBeNull();
      expect(resynced).toEqual([]);
      expect((await read(cases.personal)).isDeleted).toBe(false);

      await expect(trash(cases.mine)).resolves.toMatchObject({
        id: cases.mine,
        isDeleted: true,
      });
      expect((await read(cases.mine)).isDeleted).toBe(true);
      expect(resynced).toEqual([
        { ids: [cases.mine], organizationId: owner.organizationId },
      ]);
      await expect(trash(cases.mine)).resolves.toBeNull();
    });

    it('mirrors characters again after a removal and a restore by patch', async () => {
      const id = await seedAsset();
      const mirrored = { ids: [id], organizationId: owner.organizationId };

      await inRequest(() => guarded.remove(id));
      expect(resynced).toEqual([mirrored]);

      const live = await seedAsset();
      await worker.patch(live, { isDeleted: false });
      expect(resynced).toEqual([mirrored, { ...mirrored, ids: [live] }]);
    });

    it('keeps the asset trashed when characters cannot be mirrored', async () => {
      resyncError = new Error('db down');
      const id = await seedAsset();

      await expect(
        worker.softDeleteOneScoped({
          editor: editor(),
          id,
          organizationId: owner.organizationId,
        }),
      ).resolves.toMatchObject({ id });
      expect((await read(id)).isDeleted).toBe(true);
    });
  });

  describe('reading the Library', () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute));
    const page = (
      params: Partial<Parameters<IngredientsService['listLibraryAssets']>[0]>,
    ) =>
      inRequest(() =>
        guarded.listLibraryAssets({
          category: IngredientCategory.IMAGE,
          limit: 50,
          offset: 0,
          organizationId: owner.organizationId,
          viewerId: owner.userId,
          ...params,
        }),
      );
    const idsOf = async (params: Parameters<typeof page>[0] = {}) =>
      (await page(params)).map(({ id }) => id);

    it('lists usable assets of one organization and category, newest first', async () => {
      const older = await seedAsset({ createdAt: at(1) });
      const newer = await seedAsset({ createdAt: at(2) });
      const newest = await seedAsset({ createdAt: at(3) });
      await seedAsset(otherOwner);
      await seedAsset({ isDeleted: true });
      await seedAsset({ category: IngredientCategory.VIDEO });
      for (const status of [
        IngredientStatus.FAILED,
        IngredientStatus.ARCHIVED,
        IngredientStatus.REJECTED,
      ])
        await seedAsset({ status });
      const training = await db.training.create({
        data: { organizationId: owner.organizationId, userId: owner.userId },
      });
      await seedAsset({ trainingId: training.id });

      expect(await idsOf()).toEqual([newest, newer, older]);
      expect(await idsOf({ limit: 1, offset: 1 })).toEqual([newer]);
    });

    it('filters by brand, origin and shelf together', async () => {
      const folder = await db.folder.create({
        data: {
          label: 'Launch',
          organizationId: owner.organizationId,
          userId: owner.userId,
        },
      });
      const otherBrandId = await seedBrand(owner.organizationId, owner.userId);
      const generated = { origin: IngredientOrigin.GENERATED };
      const unsorted = await seedAsset({ ...generated, createdAt: at(4) });
      const filed = await seedAsset({
        ...generated,
        createdAt: at(3),
        folderId: folder.id,
      });
      const uploaded = await seedAsset({
        createdAt: at(2),
        origin: IngredientOrigin.UPLOADED,
      });
      const otherBrand = await seedAsset({
        ...generated,
        brandId: otherBrandId,
        createdAt: at(1),
      });
      const { brandId } = owner;

      expect(await idsOf()).toEqual([unsorted, filed, uploaded, otherBrand]);
      expect(await idsOf({ brandId })).toEqual([unsorted, filed, uploaded]);
      expect(await idsOf({ origin: IngredientOrigin.UPLOADED })).toEqual([
        uploaded,
      ]);
      expect(
        await idsOf({ ...generated, brandId, shelf: LibraryShelf.UNSORTED }),
      ).toEqual([unsorted]);
      expect(await idsOf({ folderId: folder.id })).toEqual([filed]);
      expect(await idsOf({ folderId: null })).toEqual([
        unsorted,
        uploaded,
        otherBrand,
      ]);
    });

    it('filters by tags, alone and with a shelf, and returns the live tags', async () => {
      const [tag, second] = [await seedTag('hero'), await seedTag('launch')];
      const deletedTag = await seedTag('gone');
      await db.tag.update({
        data: { isDeleted: true },
        where: { id: deletedTag },
      });
      const both = await seedAsset({
        createdAt: at(3),
        tags: { connect: [tag, second, deletedTag].map((id) => ({ id })) },
      } as Seed);
      const one = await seedAsset({
        createdAt: at(2),
        tags: { connect: [{ id: tag }] },
      } as Seed);
      const archivedBoth = await seedAsset({
        status: IngredientStatus.ARCHIVED,
        tags: { connect: [{ id: tag }, { id: second }] },
      } as Seed);
      await seedAsset();
      const has = (id: string) => ({
        tags: { some: { id, isDeleted: false } },
      });
      const hasBoth = { AND: [has(tag), has(second)] };

      const rows = await page({ tagFilter: has(tag) });
      expect(rows.map(({ id }) => id)).toEqual([both, one]);
      const liveTags = (rows[0]?.tags ?? []) as unknown as Array<{
        id: string;
      }>;
      expect(new Set(liveTags.map(({ id }) => id))).toEqual(
        new Set([tag, second]),
      );
      expect(
        await idsOf({ shelf: LibraryShelf.UNSORTED, tagFilter: hasBoth }),
      ).toEqual([both]);
      expect(
        await idsOf({ shelf: LibraryShelf.ARCHIVED, tagFilter: hasBoth }),
      ).toEqual([archivedBoth]);
    });

    it('sorts by name and finds a name in any case', async () => {
      const second = await seedAsset({ label: 'Spring LAUNCH' });
      const first = await seedAsset({ label: 'Launch teaser' });
      const other = await seedAsset({ label: 'Behind the scenes' });
      const sort = LibraryAssetSort.NAME;

      expect(await idsOf({ sort })).toEqual([other, first, second]);
      expect(await idsOf({ labelQuery: 'launch', sort })).toEqual([
        first,
        second,
      ]);
    });

    it('counts shelves, storage and trash for one brand', async () => {
      const seedMany = async (count: number, data: Seed) => {
        for (let index = 0; index < count; index += 1) await seedAsset(data);
      };
      await seedMany(3, { fileSize: 40 });
      await seedMany(1, { category: IngredientCategory.VIDEO, fileSize: 5 });
      await seedMany(2, { fileSize: 40, status: IngredientStatus.REJECTED });
      await seedMany(1, { fileSize: 40, status: IngredientStatus.ARCHIVED });
      await seedMany(1, {
        isFavorite: true,
        status: IngredientStatus.PROCESSING,
      });
      await seedMany(2, { isDeleted: true });
      await seedMany(1, { isDeleted: true, storagePurgedAt: new Date() });
      await seedMany(1, { ...otherOwner, fileSize: 1000 });
      await seedMany(1, { brandId: null, fileSize: 1000 });

      const summary = await inRequest(() =>
        guarded.getLibrarySummary(owner.organizationId, {
          brandId: owner.brandId,
        }),
      );

      expect(summary).toMatchObject({
        byCategory: { IMAGE: 4, VIDEO: 1 },
        byShelf: {
          [LibraryShelf.ARCHIVED]: 1,
          [LibraryShelf.FAILED]: 0,
          [LibraryShelf.GENERATING]: 1,
          [LibraryShelf.REJECTED]: 2,
          [LibraryShelf.UNSORTED]: 4,
        },
        starredCount: 1,
        storageBytes: 125,
        total: 5,
        trashedCount: 2,
      });
    });

    it('links external media without a stored file to its provider', async () => {
      const id = await seedAsset({ label: 'External' });
      const { metadataId } = await read(id);
      await db.metadata.update({
        data: { result: 'https://media.example.com/video-1.mp4' },
        where: { id: metadataId ?? '' },
      });

      // Computed links are off while media needs authorization.
      const authorized = new IngredientsService(
        asPrismaService(
          db.$extends(
            createMediaUrlExtension({
              cdnUrl: 'http://127.0.0.1',
              isAuthorizationRequired: true,
            }),
          ),
        ),
        silentLogger,
        moduleRef,
      );
      const found = await authorized.findOne({ id }, [{ path: 'metadata' }]);

      expect(found?.cdnUrl).toBe('https://media.example.com/video-1.mp4');
    });

    it('pages public assets newest first with their total', async () => {
      const ids: string[] = [];
      for (const minute of [1, 2, 3])
        ids.unshift(
          await seedAsset({ createdAt: at(minute), scope: AssetScope.PUBLIC }),
        );
      await seedAsset();
      const list = (pageNumber: number) =>
        worker.findAll(
          {
            orderBy: [{ createdAt: -1 }, { id: -1 }],
            where: {
              isDeleted: false,
              organizationId: owner.organizationId,
              scope: AssetScope.PUBLIC,
              status: IngredientStatus.GENERATED,
            },
          },
          { limit: 2, page: pageNumber },
          false,
        );

      const [first, second] = [await list(1), await list(2)];

      expect(first.docs.map(({ id }) => id)).toEqual(ids.slice(0, 2));
      expect(second.docs.map(({ id }) => id)).toEqual(ids.slice(2));
      expect(first.totalDocs).toBe(3);
    });

    it('lists top assets by category (#564)', async () => {
      const edit = await seedAsset({
        category: IngredientCategory.IMAGE_EDIT,
        createdAt: at(2),
      });
      const video = await seedAsset({
        category: IngredientCategory.VIDEO,
        createdAt: at(1),
      });
      await seedAsset(otherOwner);
      const top = async (category?: IngredientCategory) => {
        const { docs, totalDocs } = await inRequest(() =>
          guarded.findTopByVotes({
            category,
            organizationId: owner.organizationId,
          }),
        );
        return { ids: docs.map(({ id }) => id), totalDocs };
      };

      expect(await top()).toEqual({ ids: [edit, video], totalDocs: 2 });
      expect(await top(IngredientCategory.VIDEO)).toEqual({
        ids: [video],
        totalDocs: 1,
      });
      expect(await top(IngredientCategory.IMAGE_EDIT)).toEqual({
        ids: [edit],
        totalDocs: 1,
      });
    });
  });
});
