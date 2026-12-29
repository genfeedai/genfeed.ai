import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { AssetsController } from '@api/collections/assets/controllers/assets.controller';
import { AssetQueryDto } from '@api/collections/assets/dto/assets-query.dto';
import { AssetsService } from '@api/collections/assets/services/assets.service';
import { tenantReadQuery } from '@api-test/helpers/tenant-read.fixture';
import {
  AssetCategory,
  AssetParent,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import { type Prisma, PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { PrismaService } from '@libs/prisma/prisma.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { PrismaPg } from '@prisma/adapter-pg';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: use an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

/** One user, two organizations, inside the CLOUD tenant guard. */
describe.skipIf(!connectionString)('assets of the current organization', () => {
  const db = connectionString
    ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
    : null;
  const database = () => {
    if (!db)
      throw new Error('BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL is required');
    return db;
  };

  const userId = randomUUID();
  const orgs = { a: randomUUID(), b: randomUUID() };
  const brands = { a: randomUUID(), b: randomUUID() };
  const images = { a: randomUUID(), b: randomUUID() };
  const names = new Map<string, string>();
  const ids = new Map<string, string>();
  let prisma: PrismaService;
  let controller: AssetsController;

  const user: AuthenticatedUser = {
    brandId: brands.b,
    id: userId,
    isSuperAdmin: false,
    organizationId: orgs.b,
    userId,
  };
  const request = { originalUrl: '/v1/assets', params: {}, query: {} } as never;
  const inB = <T>(work: () => Promise<T>) =>
    runWithTenantContext({ organizationId: orgs.b }, work);
  const idOf = (name: string) => ids.get(name) ?? '';

  beforeAll(async () => {
    prisma = new PrismaService({
      get: (key: string) =>
        ({ DATABASE_URL: connectionString, GENFEED_CLOUD: '1' })[
          key as 'DATABASE_URL' | 'GENFEED_CLOUD'
        ],
      mediaUrlConfig: { cdnUrl: 'https://cdn.test' },
    } as never);
    controller = new AssetsController(
      new AssetsService(prisma as never, createMockLogger()),
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await database().user.create({ data: { handle: userId, id: userId } });
    for (const key of ['a', 'b'] as const) {
      const organizationId = orgs[key];
      await database().organization.create({
        data: {
          id: organizationId,
          label: organizationId,
          slug: organizationId,
          userId,
        },
      });
      await database().brand.create({
        data: {
          id: brands[key],
          label: brands[key],
          organizationId,
          slug: brands[key],
          userId,
        },
      });
      await database().ingredient.create({
        data: {
          category: IngredientCategory.IMAGE,
          id: images[key],
          organizationId,
          status: IngredientStatus.GENERATED,
          userId,
        },
      });
    }
  });

  beforeEach(async () => {
    const parents: Record<string, Partial<Prisma.AssetCreateManyInput>> = {
      'a-brand': { parentBrandId: brands.a, parentOrgId: orgs.a },
      'a-brand-unstamped': { parentBrandId: brands.a },
      'a-image': {
        parentIngredientId: images.a,
        parentType: AssetParent.INGREDIENT,
      },
      'a-organization': {
        parentOrgId: orgs.a,
        parentType: AssetParent.ORGANIZATION,
      },
      'b-brand': { parentBrandId: brands.b, parentOrgId: orgs.b },
      'b-brand-unstamped': { parentBrandId: brands.b },
      'b-image': {
        parentIngredientId: images.b,
        parentType: AssetParent.INGREDIENT,
      },
      'b-organization': {
        parentOrgId: orgs.b,
        parentType: AssetParent.ORGANIZATION,
      },
      unattached: {},
    };
    for (const [name, parent] of Object.entries(parents)) {
      const id = randomUUID();
      ids.set(name, id);
      names.set(id, name);
      await database().asset.create({
        data: {
          category: AssetCategory.REFERENCE,
          id,
          parentType: AssetParent.BRAND,
          userId,
          ...parent,
        },
      });
    }
  });

  afterEach(async () => {
    await database().asset.deleteMany({ where: { userId } });
  });

  afterAll(async () => {
    const organizationId = { in: Object.values(orgs) };
    await database().ingredient.deleteMany({ where: { organizationId } });
    await database().brand.deleteMany({ where: { organizationId } });
    await database().organizationSetting.deleteMany({
      where: { organizationId },
    });
    await database().organization.deleteMany({
      where: { id: organizationId },
    });
    await database().user.deleteMany({ where: { id: userId } });
    await db?.$disconnect();
    await prisma?.$disconnect();
  });

  it.each([
    [AssetParent.ORGANIZATION, ['b-organization']],
    [AssetParent.INGREDIENT, ['b-image']],
    [AssetParent.BRAND, ['b-brand', 'b-brand-unstamped']],
  ])('lists %s assets', async (parentType, expected) => {
    const page = await inB(() =>
      controller.findAll(
        user,
        tenantReadQuery(AssetQueryDto, { parentType }),
        request,
      ),
    );
    const listed = (page.data as { id: string }[]).map(({ id }) =>
      names.get(id),
    );
    expect(listed.sort()).toEqual(expected);
  });

  it.each(['a-brand', 'a-brand-unstamped', 'a-image', 'a-organization'])(
    'does not open, change or delete %s',
    async (name) => {
      const id = idOf(name);
      const attempts = [
        () => controller.findOne(request, id, user),
        () => controller.update(request, id, user, { isDeleted: true }),
        () => controller.remove(request, id, user),
      ];
      for (const attempt of attempts) {
        await expect(inB(attempt)).rejects.toMatchObject({ status: 404 });
      }
      await expect(
        database().asset.findUnique({ where: { id } }),
      ).resolves.toMatchObject({ isDeleted: false });
    },
  );

  it.each([
    'b-brand',
    'b-brand-unstamped',
    'b-image',
    'b-organization',
    'unattached',
  ])('still opens and deletes %s', async (name) => {
    const id = idOf(name);
    await expect(
      inB(() => controller.findOne(request, id, user)),
    ).resolves.toMatchObject({ data: { id } });
    await inB(() => controller.remove(request, id, user));
    await expect(
      database().asset.findUnique({ where: { id } }),
    ).resolves.toMatchObject({ isDeleted: true });
  });
});
