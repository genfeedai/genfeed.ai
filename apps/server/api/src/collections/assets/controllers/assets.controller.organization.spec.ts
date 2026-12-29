import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { AssetsController } from '@api/collections/assets/controllers/assets.controller';
import { AssetQueryDto } from '@api/collections/assets/dto/assets-query.dto';
import { AssetsService } from '@api/collections/assets/services/assets.service';
import { tenantReadQuery } from '@api-test/helpers/tenant-read.fixture';
import { AssetParent } from '@genfeedai/contracts';

type Row = Record<string, unknown> & { id: string };
type Where = Record<string, unknown>;

/** Evaluates the parts of a Prisma filter that decide who an asset belongs to. */
function matches(row: Row, where: Where): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (expected === undefined) return true;
    if (key === 'AND')
      return [expected].flat().every((part) => matches(row, part as Where));
    if (key === 'OR')
      return (expected as Where[]).some((part) => matches(row, part));
    if (key === 'NOT') return !matches(row, expected as Where);
    const actual = row[key] ?? null;
    return expected !== null && typeof expected === 'object'
      ? (expected as { in: unknown[] }).in.includes(actual)
      : actual === expected;
  });
}

const id = (n: number) =>
  `550e8400-e29b-41d4-a716-4466554400${String(n).padStart(2, '0')}`;
const asset = (n: number, parent: Where): Row => ({
  id: id(n),
  isDeleted: false,
  parentType: AssetParent.INGREDIENT,
  userId: 'user-1',
  ...parent,
});

const FOREIGN = asset(1, { parentOrgId: 'org-a' });
const FOREIGN_BY_PARENT = asset(2, { parentIngredientId: 'image-a' });
const CURRENT = asset(3, { parentOrgId: 'org-b' });
const CURRENT_BY_PARENT = asset(4, { parentIngredientId: 'image-b' });
const UNATTACHED = asset(5, {});
const assets = [
  FOREIGN,
  FOREIGN_BY_PARENT,
  CURRENT,
  CURRENT_BY_PARENT,
  UNATTACHED,
];
const images: Row[] = [
  { id: 'image-a', organizationId: 'org-a' },
  { id: 'image-b', organizationId: 'org-b' },
];

const user: AuthenticatedUser = {
  brandId: 'brand-b',
  id: 'user-1',
  isSuperAdmin: false,
  organizationId: 'org-b',
  userId: 'user-1',
};
const request = { originalUrl: '/v1/assets', params: {}, query: {} } as never;

function setup() {
  const removed: string[] = [];
  const table = (rows: Row[]) => ({
    findMany: async ({ where }: { where: Where }) =>
      rows.filter((row) => matches(row, where)),
  });
  const findOne = async (where: Where) =>
    assets.find((row) => matches(row, where)) ?? null;
  const service = Object.assign(Object.create(AssetsService.prototype), {
    findAll: async ({ where }: { where: Where }) => ({
      docs: assets.filter((row) => matches(row, where)),
    }),
    findOne,
    findOneSelect: findOne,
    prisma: {
      article: table([]),
      asset: table(assets),
      brand: table([]),
      ingredient: table(images),
    },
    remove: async (assetId: string) => {
      removed.push(assetId);
      return assets.find((row) => row.id === assetId);
    },
  }) as AssetsService;
  const controller = new AssetsController(
    service,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { controller, removed };
}

describe('assets of the current organization', () => {
  it('lists the assets of the current organization', async () => {
    const page = await setup().controller.findAll(
      user,
      tenantReadQuery(AssetQueryDto, { parentType: AssetParent.INGREDIENT }),
      request,
    );
    expect((page.data as { id: string }[]).map((row) => row.id)).toEqual([
      CURRENT.id,
      CURRENT_BY_PARENT.id,
      UNATTACHED.id,
    ]);
  });

  it.each([
    ['another organization', FOREIGN],
    ['a parent in another organization', FOREIGN_BY_PARENT],
  ])('does not open or delete an asset of %s', async (_name, row) => {
    const { controller, removed } = setup();
    await expect(
      controller.findOne(request, row.id, user),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      controller.remove(request, row.id, user),
    ).rejects.toMatchObject({ status: 404 });
    expect(removed).toEqual([]);
  });

  it.each([
    ['the current organization', CURRENT],
    ['a parent in the current organization', CURRENT_BY_PARENT],
    ['no organization', UNATTACHED],
  ])('opens and deletes an asset of %s', async (_name, row) => {
    const { controller, removed } = setup();
    await expect(
      controller.findOne(request, row.id, user),
    ).resolves.toMatchObject({ data: { id: row.id } });
    await controller.remove(request, row.id, user);
    expect(removed).toEqual([row.id]);
  });
});
