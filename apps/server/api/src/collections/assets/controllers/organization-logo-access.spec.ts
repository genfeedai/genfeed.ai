import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { AssetsController } from '@api/collections/assets/controllers/assets.controller';
import { AssetsIngestionController } from '@api/collections/assets/controllers/operations/assets-ingestion.controller';
import type { AssetIngestionService } from '@api/collections/assets/services/asset-ingestion.service';
import type { AssetsService } from '@api/collections/assets/services/assets.service';
import type { MembersService } from '@api/collections/members/services/members.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import {
  ApiKeyScope,
  AssetCategory,
  AssetParent,
  MemberRole,
} from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { Reflector } from '@nestjs/core';

const ORGANIZATION_ID = testId('org-logo');
const BRAND_ID = testId('brand-logo');
const USER_ID = testId('user-logo');
const LOGO_ID = testId('asset-organization-logo');
const BRAND_LOGO_ID = testId('asset-brand-logo');
const REFERENCE_ID = testId('asset-reference');
const file = { originalname: 'logo.png' } as Express.Multer.File;

const ORGANIZATION_LOGO = {
  category: AssetCategory.LOGO,
  parentId: ORGANIZATION_ID,
  parentType: AssetParent.ORGANIZATION,
};
const BRAND_LOGO = {
  category: AssetCategory.LOGO,
  parentId: BRAND_ID,
  parentType: AssetParent.BRAND,
};

/** Both asset controllers over one in-memory table, with the real role check. */
function setup(role: MemberRole, overrides: Partial<AuthenticatedUser> = {}) {
  const rows = new Map<string, Record<string, unknown>>([
    [LOGO_ID, { ...ORGANIZATION_LOGO, id: LOGO_ID }],
    [BRAND_LOGO_ID, { ...BRAND_LOGO, id: BRAND_LOGO_ID }],
    [
      REFERENCE_ID,
      {
        category: AssetCategory.REFERENCE,
        id: REFERENCE_ID,
        parentType: AssetParent.ORGANIZATION,
      },
    ],
  ]);
  const uploads: unknown[] = [];
  const roles = new RolesGuard(new Reflector(), {
    findOne: async () => ({ role: { key: role } }),
  } as unknown as MembersService);
  const user: AuthenticatedUser = {
    brandId: BRAND_ID,
    id: USER_ID,
    isSuperAdmin: false,
    organizationId: ORGANIZATION_ID,
    userId: USER_ID,
    ...overrides,
  };
  const request = {
    body: {},
    originalUrl: '/v1/assets',
    params: {},
    query: {},
    user,
  } as never;
  const assets = new AssetsController(
    {
      buildOwnedWhere: async () => ({ userId: USER_ID }),
      findOneSelect: async ({ id }: { id: string }) => rows.get(id) ?? null,
      patch: async (id: string, data: Record<string, unknown>) => {
        const row = { ...rows.get(id), ...data };
        rows.set(id, row);
        return row;
      },
      patchAll: async () => undefined,
      remove: async (id: string) => {
        const row = rows.get(id);
        rows.delete(id);
        return row;
      },
    } as unknown as AssetsService,
    { findOneSelect: async () => ({ id: BRAND_ID }) } as never,
    {
      del: async () => undefined,
      invalidateByTags: async () => undefined,
    } as never,
    { publishBrandRefresh: async () => undefined } as never,
    roles,
  );
  const ingestion = new AssetsIngestionController(
    {
      createUpload: async (_user: unknown, _file: unknown, dto: object) => {
        uploads.push(dto);
        return { ...dto, id: testId('asset-uploaded') };
      },
    } as unknown as AssetIngestionService,
    createMockLogger(),
    roles,
  );
  return {
    remove: (id: string) => assets.remove(request, id, user),
    rows,
    update: (id: string, dto: object) =>
      assets.update(request, id, user, dto as never),
    upload: (dto: object) =>
      ingestion.createUpload(request, user, file, dto as never),
    uploads,
  };
}

const refused = { status: 403 };

describe('who may change the organization logo', () => {
  it.each([MemberRole.CREATOR, MemberRole.USER])(
    'refuses a %s every way of changing it and leaves it in place',
    async (role) => {
      const { remove, rows, update, upload, uploads } = setup(role);
      const before = structuredClone([...rows]);

      await expect(upload(ORGANIZATION_LOGO)).rejects.toMatchObject(refused);
      // An asset turned into the logo, by both fields or by the missing one.
      await expect(
        update(BRAND_LOGO_ID, ORGANIZATION_LOGO),
      ).rejects.toMatchObject(refused);
      await expect(
        update(BRAND_LOGO_ID, { parentType: AssetParent.ORGANIZATION }),
      ).rejects.toMatchObject(refused);
      await expect(
        update(REFERENCE_ID, { category: AssetCategory.LOGO }),
      ).rejects.toMatchObject(refused);
      // The logo itself: restored, retired, moved away or deleted.
      for (const change of [
        { isDeleted: false },
        { isDeleted: true },
        BRAND_LOGO,
      ]) {
        await expect(update(LOGO_ID, change)).rejects.toMatchObject(refused);
      }
      await expect(remove(LOGO_ID)).rejects.toMatchObject(refused);

      expect(uploads).toEqual([]);
      expect([...rows]).toEqual(before);
    },
  );

  it.each([
    ['an owner', MemberRole.OWNER, {}],
    ['an admin', MemberRole.ADMIN, {}],
    ['a platform superadmin', MemberRole.CREATOR, { isSuperAdmin: true }],
    [
      "an admin's key with the admin scope",
      MemberRole.ADMIN,
      { isApiKey: true, scopes: [ApiKeyScope.ADMIN] },
    ],
  ])('lets %s upload, set and delete it', async (_who, role, overrides) => {
    const { remove, rows, update, upload, uploads } = setup(role, overrides);

    await upload(ORGANIZATION_LOGO);
    await update(REFERENCE_ID, { category: AssetCategory.LOGO });
    await remove(LOGO_ID);

    expect(uploads).toEqual([ORGANIZATION_LOGO]);
    expect(rows.get(REFERENCE_ID)?.category).toBe(AssetCategory.LOGO);
    expect(rows.has(LOGO_ID)).toBe(false);
  });

  it.each([
    [MemberRole.CREATOR, [ApiKeyScope.ADMIN]],
    [MemberRole.OWNER, [ApiKeyScope.ORGANIZATION_SETTINGS_WRITE]],
  ])('refuses an API key of a %s with the scopes %s', async (role, scopes) => {
    const { upload, uploads } = setup(role, { isApiKey: true, scopes });

    await expect(upload(ORGANIZATION_LOGO)).rejects.toMatchObject(refused);
    expect(uploads).toEqual([]);
  });

  it('leaves brand logos and other organization images to a creator', async () => {
    const { remove, rows, update, upload, uploads } = setup(MemberRole.CREATOR);
    const reference = {
      ...ORGANIZATION_LOGO,
      category: AssetCategory.REFERENCE,
    };

    await upload(BRAND_LOGO);
    await upload(reference);
    await update(REFERENCE_ID, BRAND_LOGO);
    await remove(BRAND_LOGO_ID);

    expect(uploads).toEqual([BRAND_LOGO, reference]);
    expect(rows.get(REFERENCE_ID)).toMatchObject(BRAND_LOGO);
    expect(rows.has(BRAND_LOGO_ID)).toBe(false);
  });
});
