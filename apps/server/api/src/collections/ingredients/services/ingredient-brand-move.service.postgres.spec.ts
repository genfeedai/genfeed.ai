import { randomUUID } from 'node:crypto';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { IngredientsMovesController } from '@api/collections/ingredients/controllers/ingredients-moves.controller';
import {
  IngredientBrandMoveService,
  type MoveIngredientsToBrandParams,
} from '@api/collections/ingredients/services/ingredient-brand-move.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ROLES_KEY } from '@api/helpers/decorators/roles/roles.decorator';
import {
  RolesGuard,
  type RolesGuardRequest,
} from '@api/helpers/guards/roles/roles.guard';
import { resolveApiKeyEffectiveMemberRole } from '@api/helpers/utils/auth/api-key-role.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ApiKeyScope,
  AssetScope,
  IngredientCategory,
  IngredientStatus,
  MemberRole,
} from '@genfeedai/contracts';
import {
  MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY,
  MCP_OAUTH_SESSION_KIND,
} from '@genfeedai/contracts/constants';
import { PrismaClient } from '@genfeedai/prisma';
import type { ConfigService } from '@libs/config/config.service';
import type { LoggerService } from '@libs/logger/logger.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { ForbiddenException } from '@nestjs/common';
import { type ModuleRef, Reflector } from '@nestjs/core';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

/**
 * Library assets moved to another brand (#13016), through the real
 * tenant-guarded `PrismaService` against PostgreSQL: a move inside one
 * organization, a move to another organization the caller belongs to, and
 * every refusal the move must make without touching the asset.
 */
describe.skipIf(!connectionString)(
  'IngredientBrandMoveService PostgreSQL (#13016)',
  () => {
    const raw = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const database = () => {
      if (!raw) {
        throw new Error('BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL is required');
      }
      return raw;
    };
    const configService = {
      get: (key: string) =>
        ({ DATABASE_URL: connectionString, GENFEED_CLOUD: '1' })[
          key as 'DATABASE_URL' | 'GENFEED_CLOUD'
        ],
      mediaUrlConfig: { cdnUrl: 'https://cdn.test' },
    } as unknown as ConfigService;
    const logger = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };

    const suffix = randomUUID().slice(0, 8);
    const id = (name: string) => `move-${name}-${suffix}`;
    const userId = id('user');
    const otherUserId = id('other-user');
    const orgA = randomUUID();
    const orgB = id('org-b');
    const orgC = id('org-c');
    const brandA1 = id('brand-a1');
    const brandA2 = id('brand-a2');
    const brandB1 = id('brand-b1');
    const brandC1 = id('brand-c1');
    const sharedFolderA = id('folder-shared-a');
    const brandFolderA1 = id('folder-a1');
    const orgTagA = id('tag-org-a');
    const brandTagA1 = id('tag-a1');
    const globalTag = id('tag-global');
    const personaA = id('persona-a');
    const promptA = id('prompt-a');
    const metadataId = id('metadata');
    const postA = id('post-a');

    let guarded: PrismaService;
    let service: IngredientBrandMoveService;
    let members: MembersService;
    const keyUser = {
      apiKeyId: id('key'),
      brandId: brandA1,
      id: userId,
      userId,
      organizationId: orgA,
      isApiKey: true,
      scopes: [ApiKeyScope.IMAGES_UPDATE],
    };
    const moveWithKey = async (
      ids: string[],
      targetBrandId: string,
      allowedBrandIds?: string[],
    ) => {
      const user = { ...keyUser, allowedBrandIds };
      const reflector = new Reflector();
      const controller = new IngredientsMovesController(
        service,
        logger as unknown as LoggerService,
        {
          get: () => ({ invalidateByTags: async () => 0 }),
        } as unknown as ModuleRef,
      );
      const guard = new RolesGuard(reflector, members);
      await guard.assertRoles(
        { user } as RolesGuardRequest,
        reflector.get(ROLES_KEY, controller.move),
      );
      return runWithTenantContext({ organizationId: orgA }, () =>
        controller.move(user, { ids, targetBrandId }),
      );
    };
    let seededIngredientIds: string[] = [];

    const baseParams = (
      ids: string[],
      targetBrandId: string,
    ): MoveIngredientsToBrandParams => ({
      actor: { userId },
      editor: { brandId: brandA1, userIds: [userId] },
      ids,
      organizationId: orgA,
      targetBrandId,
    });
    const move = (ids: string[], targetBrandId: string) =>
      runWithTenantContext({ organizationId: orgA }, () =>
        service.moveToBrand(baseParams(ids, targetBrandId)),
      );

    const asset = async (
      name: string,
      data: Partial<{
        brandId: string;
        folderId: string;
        metadataId: string;
        organizationId: string;
        parentId: string;
        personaId: string;
        promptId: string;
        scope: AssetScope;
        status: IngredientStatus;
        tagIds: string[];
        userId: string;
      }> = {},
    ): Promise<string> => {
      const assetId = id(name);
      const { tagIds, ...fields } = data;
      await database().ingredient.create({
        data: {
          brandId: brandA1,
          category: IngredientCategory.IMAGE,
          organizationId: orgA,
          status: IngredientStatus.GENERATED,
          userId,
          ...fields,
          id: assetId,
          ...(tagIds
            ? { tags: { connect: tagIds.map((tagId) => ({ id: tagId })) } }
            : {}),
        },
      });
      seededIngredientIds.push(assetId);
      return assetId;
    };

    const readAsset = (assetId: string) =>
      database().ingredient.findUniqueOrThrow({
        include: { tags: { select: { id: true } } },
        where: { id: assetId },
      });

    beforeAll(async () => {
      vi.stubEnv('GENFEED_CLOUD', '1');
      const db = database();
      guarded = new PrismaService(configService);
      members = new MembersService(
        guarded,
        logger as unknown as LoggerService,
        {} as never,
      );
      service = new IngredientBrandMoveService(
        guarded,
        new BrandAccessService(guarded),
        members,
        logger as unknown as LoggerService,
      );

      await db.user.createMany({
        data: [userId, otherUserId].map((user) => ({ handle: user, id: user })),
      });
      await db.organization.createMany({
        data: [orgA, orgB, orgC].map((orgId) => ({
          id: orgId,
          label: orgId,
          slug: orgId,
          userId: orgId === orgC ? otherUserId : userId,
        })),
      });
      await db.apiKey.create({
        data: {
          id: keyUser.apiKeyId,
          key: id('test-key'),
          label: 'Move test',
          organizationId: orgA,
          userId,
          scopes: keyUser.scopes,
          metadata: {
            kind: MCP_OAUTH_SESSION_KIND,
            resource: 'https://mcp.genfeed.ai/mcp',
            mcpAccessMode: 'standard',
            [MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY]: true,
          },
        },
      });
      await db.brand.createMany({
        data: [
          { id: brandA1, organizationId: orgA },
          { id: brandA2, organizationId: orgA },
          { id: brandB1, organizationId: orgB },
          { id: brandC1, organizationId: orgC },
        ].map((brand) => ({
          ...brand,
          label: brand.id,
          slug: brand.id,
          userId: brand.organizationId === orgC ? otherUserId : userId,
        })),
      });
      // Roles are shared reference rows: upserted, never deleted.
      const owner = await db.role.upsert({
        create: { key: MemberRole.OWNER, label: 'Owner' },
        update: {},
        where: { key: MemberRole.OWNER },
      });
      // A member of A and B; only the other user belongs to C.
      await db.member.createMany({
        data: [
          { currentBrandId: brandA1, organizationId: orgA, userId },
          { currentBrandId: brandB1, organizationId: orgB, userId },
          {
            currentBrandId: brandC1,
            organizationId: orgC,
            userId: otherUserId,
          },
        ].map((member) => ({
          ...member,
          isActive: true,
          roleId: owner.id,
          roleKey: MemberRole.OWNER,
        })),
      });
      await db.folder.createMany({
        data: [
          { id: sharedFolderA, label: 'Shared' },
          { brandId: brandA1, id: brandFolderA1, label: 'Brand A1' },
        ].map((folder) => ({ ...folder, organizationId: orgA, userId })),
      });
      await db.tag.createMany({
        data: [
          { id: orgTagA, label: 'org-wide', organizationId: orgA },
          {
            brandId: brandA1,
            id: brandTagA1,
            label: 'brand-a1',
            organizationId: orgA,
          },
          { id: globalTag, label: 'global' },
        ],
      });
      await db.persona.create({
        data: {
          id: personaA,
          label: 'Padel coach',
          organizationId: orgA,
          userId,
        },
      });
      await db.prompt.create({
        data: {
          brandId: brandA1,
          id: promptA,
          organizationId: orgA,
          original: 'A padel rally at sunset',
          userId,
        },
      });
      await db.metadata.create({
        data: { extension: 'MP4', id: metadataId, label: 'rally.mp4' },
      });
    });

    beforeEach(() => {
      // Brand access checks membership on Cloud only; the unit setup unstubs
      // env after every test, so stub it again for each one.
      vi.stubEnv('GENFEED_CLOUD', '1');
      seededIngredientIds = [];
    });

    afterEach(async () => {
      const db = database();
      const ids = seededIngredientIds;
      await db.postIngredient.deleteMany({
        where: { ingredientId: { in: ids } },
      });
      await db.post.deleteMany({ where: { id: postA } });
      await db.caption.deleteMany({ where: { ingredientId: { in: ids } } });
      await db.mediaModeration.deleteMany({
        where: { ingredientId: { in: ids } },
      });
      // Children first: lineage points at the parent.
      await db.ingredient.deleteMany({
        where: { id: { in: ids }, parentId: { not: null } },
      });
      await db.ingredient.deleteMany({ where: { id: { in: ids } } });
      await db.prompt.deleteMany({
        where: { id: { not: promptA }, original: 'A padel rally at sunset' },
      });
    });

    afterAll(async () => {
      if (!raw) {
        return;
      }
      await raw.prompt.deleteMany({ where: { userId } });
      await raw.metadata.deleteMany({ where: { id: metadataId } });
      await raw.persona.deleteMany({ where: { id: personaA } });
      await raw.tag.deleteMany({
        where: { id: { in: [orgTagA, brandTagA1, globalTag] } },
      });
      await raw.folder.deleteMany({ where: { userId } });
      await raw.apiKey.deleteMany({ where: { id: keyUser.apiKeyId } });
      await raw.member.deleteMany({
        where: { userId: { in: [userId, otherUserId] } },
      });
      await raw.brand.deleteMany({
        where: { id: { in: [brandA1, brandA2, brandB1, brandC1] } },
      });
      await raw.organization.deleteMany({
        where: { id: { in: [orgA, orgB, orgC] } },
      });
      await raw.user.deleteMany({
        where: { id: { in: [userId, otherUserId] } },
      });
      await raw.$disconnect();
      await guarded.$disconnect();
    });

    it('moves an editable asset with a capped owner MCP key and refuses a private one', async () => {
      expect(resolveApiKeyEffectiveMemberRole(keyUser, MemberRole.OWNER)).toBe(
        MemberRole.USER,
      );
      const owned = await asset('key-owned');
      const hidden = await asset('key-hidden', {
        userId: otherUserId,
        scope: AssetScope.USER,
      });
      const result = await moveWithKey([owned, hidden], brandB1);
      expect(result.refused).toEqual([{ id: hidden, reason: 'not_editable' }]);
      await expect(readAsset(owned)).resolves.toMatchObject({
        organizationId: orgB,
        brandId: brandB1,
      });
      await expect(readAsset(hidden)).resolves.toMatchObject({
        organizationId: orgA,
        brandId: brandA1,
      });
    });

    it('refuses the same switchable key without target membership', async () => {
      const owned = await asset('key-nonmember');
      await expect(moveWithKey([owned], brandC1)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(readAsset(owned)).resolves.toMatchObject({
        organizationId: orgA,
        brandId: brandA1,
      });
    });

    it('does not expose owned assets outside the key’s source brand grant', async () => {
      const owned = await asset('key-outside-grant', { brandId: brandA2 });
      const result = await moveWithKey([owned], brandA1, [brandA1]);
      expect(result.refused).toEqual([{ id: owned, reason: 'not_found' }]);
      await expect(readAsset(owned)).resolves.toMatchObject({
        organizationId: orgA,
        brandId: brandA2,
      });
    });

    it('keeps ordinary source members out even when they own the asset', async () => {
      const db = database();
      const basic = await db.role.upsert({
        create: { key: MemberRole.USER, label: 'User' },
        update: {},
        where: { key: MemberRole.USER },
      });
      const member = await db.member.create({
        data: {
          organizationId: orgA,
          userId: otherUserId,
          currentBrandId: brandA1,
          roleId: basic.id,
          roleKey: MemberRole.USER,
          isActive: true,
        },
      });
      try {
        const owned = await asset('basic-owned', { userId: otherUserId });
        await expect(
          runWithTenantContext({ organizationId: orgA }, () =>
            service.moveToBrand({
              ...baseParams([owned], brandC1),
              actor: { userId: otherUserId },
              editor: { brandId: brandA1, userIds: [otherUserId] },
            }),
          ),
        ).rejects.toThrow('active source editor');
        await expect(readAsset(owned)).resolves.toMatchObject({
          organizationId: orgA,
          brandId: brandA1,
        });
      } finally {
        await db.member.delete({ where: { id: member.id } });
      }
    });

    it('moves assets to another brand of the same organization', async () => {
      const inBrandFolder = await asset('same-brand-folder', {
        folderId: brandFolderA1,
        tagIds: [orgTagA, brandTagA1, globalTag],
      });
      const inSharedFolder = await asset('same-shared-folder', {
        folderId: sharedFolderA,
        personaId: personaA,
        promptId: promptA,
      });

      const result = await move([inBrandFolder, inSharedFolder], brandA2);

      expect(result.refused).toEqual([]);
      expect(result).toMatchObject({
        targetBrandId: brandA2,
        targetOrganizationId: orgA,
      });
      expect(result.moved).toEqual(
        expect.arrayContaining([
          {
            brandId: brandA2,
            droppedTagIds: [brandTagA1],
            folderId: null,
            id: inBrandFolder,
            isCharacterCleared: false,
            organizationId: orgA,
          },
          {
            brandId: brandA2,
            droppedTagIds: [],
            folderId: sharedFolderA,
            id: inSharedFolder,
            isCharacterCleared: false,
            organizationId: orgA,
          },
        ]),
      );

      const first = await readAsset(inBrandFolder);
      expect(first.brandId).toBe(brandA2);
      expect(first.folderId).toBeNull();
      expect(first.tags.map((tag) => tag.id).sort()).toEqual(
        [globalTag, orgTagA].sort(),
      );
      const second = await readAsset(inSharedFolder);
      expect(second).toMatchObject({
        brandId: brandA2,
        folderId: sharedFolderA,
        organizationId: orgA,
        personaId: personaA,
        promptId: promptA,
      });
    });

    it('moves an asset to a brand of another organization the caller belongs to, with its history', async () => {
      const parent = await asset('cross-parent');
      const moved = await asset('cross-child', {
        folderId: sharedFolderA,
        metadataId,
        parentId: parent,
        personaId: personaA,
        promptId: promptA,
        tagIds: [orgTagA, globalTag],
      });
      const db = database();
      await db.caption.create({
        data: {
          content: 'Match point',
          ingredientId: moved,
          organizationId: orgA,
          userId,
        },
      });
      await db.mediaModeration.create({
        data: {
          assetHash: 'hash',
          candidateVerdict: {},
          ingredientId: moved,
          mode: 'shadow',
          organizationId: orgA,
          provider: 'test',
          verdict: {},
        },
      });

      const result = await move([moved], brandB1);

      expect(result.refused).toEqual([]);
      expect(result.moved).toEqual([
        {
          brandId: brandB1,
          droppedTagIds: [orgTagA],
          folderId: null,
          id: moved,
          isCharacterCleared: true,
          organizationId: orgB,
        },
      ]);

      const row = await readAsset(moved);
      expect(row).toMatchObject({
        brandId: brandB1,
        folderId: null,
        metadataId,
        organizationId: orgB,
        parentId: parent,
        personaId: null,
        personaSlug: null,
      });
      expect(row.tags.map((tag) => tag.id)).toEqual([globalTag]);

      // The prompt is copied into the target; the original stays.
      expect(row.promptId).not.toBe(promptA);
      const copy = await db.prompt.findUniqueOrThrow({
        where: { id: row.promptId ?? '' },
      });
      expect(copy).toMatchObject({
        brandId: brandB1,
        ingredientId: moved,
        organizationId: orgB,
        original: 'A padel rally at sunset',
      });
      await expect(
        db.prompt.findUniqueOrThrow({ where: { id: promptA } }),
      ).resolves.toMatchObject({ brandId: brandA1, organizationId: orgA });

      // Rows keyed to the organization follow the asset.
      await expect(
        db.caption.findFirstOrThrow({ where: { ingredientId: moved } }),
      ).resolves.toMatchObject({ organizationId: orgB });
      await expect(
        db.mediaModeration.findFirstOrThrow({ where: { ingredientId: moved } }),
      ).resolves.toMatchObject({ organizationId: orgB });
    });

    it('refuses a target brand in an organization the caller does not belong to, moving nothing', async () => {
      const assetId = await asset('non-member-target');

      await expect(move([assetId], brandC1)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(readAsset(assetId)).resolves.toMatchObject({
        brandId: brandA1,
        organizationId: orgA,
      });
    });

    it('lists the brands of every organization the caller belongs to, and none of another', async () => {
      const targets = await service.listTargets({ userId });

      const byOrganization = Object.fromEntries(
        targets.organizations.map((organization) => [
          organization.id,
          organization.brands.map((brand) => brand.id).sort(),
        ]),
      );
      expect(byOrganization).toEqual({
        [orgA]: [brandA1, brandA2].sort(),
        [orgB]: [brandB1],
      });
      expect(
        targets.organizations.find((organization) => organization.id === orgB),
      ).toMatchObject({ label: orgB, slug: orgB });
    });

    it('refuses an unknown target brand', async () => {
      const assetId = await asset('unknown-target');

      await expect(move([assetId], id('no-brand'))).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('reports assets of another organization as not found and leaves them alone', async () => {
      const foreign = await asset('foreign', {
        brandId: brandC1,
        organizationId: orgC,
        userId: otherUserId,
      });
      const own = await asset('own');

      const result = await move([foreign, own], brandA2);

      expect(result.refused).toEqual([{ id: foreign, reason: 'not_found' }]);
      expect(result.moved.map((entry) => entry.id)).toEqual([own]);
      await expect(readAsset(foreign)).resolves.toMatchObject({
        brandId: brandC1,
        organizationId: orgC,
      });
    });

    it('refuses assets the caller cannot edit, already in the brand, or used by a post', async () => {
      const personal = await asset('personal', {
        scope: AssetScope.USER,
        userId: otherUserId,
      });
      const alreadyThere = await asset('already', { brandId: brandA2 });
      const posted = await asset('posted');
      const free = await asset('free');
      const db = database();
      await db.post.create({
        data: {
          brandId: brandA1,
          description: 'Padel highlights',
          id: postA,
          organizationId: orgA,
          userId,
        },
      });
      await db.postIngredient.create({
        data: {
          ingredientId: posted,
          organizationId: orgA,
          position: 0,
          postId: postA,
        },
      });

      const result = await move(
        [personal, alreadyThere, posted, free],
        brandA2,
      );

      expect(result.refused).toEqual(
        expect.arrayContaining([
          { id: personal, reason: 'not_editable' },
          { id: alreadyThere, reason: 'already_in_brand' },
          { id: posted, reason: 'used_by_post' },
        ]),
      );
      expect(result.refused).toHaveLength(3);
      expect(result.moved.map((entry) => entry.id)).toEqual([free]);
      await expect(readAsset(posted)).resolves.toMatchObject({
        brandId: brandA1,
      });
      await expect(readAsset(personal)).resolves.toMatchObject({
        brandId: brandA1,
      });
    });
  },
);
