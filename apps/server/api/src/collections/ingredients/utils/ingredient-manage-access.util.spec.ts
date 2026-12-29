import {
  type AssetManager,
  findManageableAssetIds,
} from '@api/collections/ingredients/utils/ingredient-manage-access.util';
import { ApiKeyScope, AssetScope } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

const ORG = 'org-1';
const BRAND = 'brand-1';

/** Memberships as the database holds them; the reader applies the query. */
const members = [
  { isActive: true, organizationId: ORG, role: 'owner', userId: 'owner' },
  { isActive: true, organizationId: ORG, role: 'admin', userId: 'admin' },
  { isActive: true, organizationId: ORG, role: 'creator', userId: 'teammate' },
  { isActive: false, organizationId: ORG, role: 'admin', userId: 'left' },
  { isActive: true, organizationId: 'org-2', role: 'owner', userId: 'foreign' },
];
const prisma = {
  member: {
    findFirst: async ({
      where,
    }: {
      where: {
        isActive: boolean;
        organizationId: string;
        userId: { in: string[] };
      };
    }) => {
      const row = members.find(
        (member) =>
          member.isActive === where.isActive &&
          member.organizationId === where.organizationId &&
          where.userId.in.includes(member.userId),
      );
      return row ? { role: { key: row.role } } : null;
    },
  },
} as never;

const row = (
  id: string,
  scope: AssetScope,
  brandId: string | null = BRAND,
) => ({
  brandId,
  id,
  scope,
  userId: 'creator',
});
const rows = [
  row('shared', AssetScope.BRAND),
  row('organization', AssetScope.ORGANIZATION),
  row('private', AssetScope.USER),
  row('other-brand', AssetScope.BRAND, 'brand-2'),
];

const manageable = async (userId: string, extra: Partial<AssetManager> = {}) =>
  [
    ...(await findManageableAssetIds(prisma, ORG, rows, {
      brandId: BRAND,
      userIds: [userId],
      ...extra,
    })),
  ].sort();

describe('findManageableAssetIds', () => {
  it('lets the creator manage everything they added', async () => {
    await expect(manageable('creator')).resolves.toEqual([
      'organization',
      'other-brand',
      'private',
      'shared',
    ]);
  });

  it.each(['owner', 'admin'])(
    'lets an organization %s manage shared assets, never a private one or another brand’s',
    async (userId) => {
      await expect(manageable(userId)).resolves.toEqual([
        'organization',
        'shared',
      ]);
    },
  );

  it.each([
    ['a teammate', 'teammate'],
    ['a removed admin', 'left'],
    ['an owner of another organization', 'foreign'],
  ])('gives %s nothing', async (_label, userId) => {
    await expect(manageable(userId)).resolves.toEqual([]);
  });

  it('caps an admin’s API key unless it holds the admin scope', async () => {
    await expect(
      manageable('admin', {
        isApiKey: true,
        scopes: [ApiKeyScope.IMAGES_DELETE],
      }),
    ).resolves.toEqual([]);
    await expect(
      manageable('admin', { isApiKey: true, scopes: [ApiKeyScope.ADMIN] }),
    ).resolves.toEqual(['organization', 'shared']);
  });
});
