import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { findRecordOutsideBrands } from '@api/collections/api-keys/utils/find-record-outside-brands.util';
import { IngredientsMovesController } from '@api/collections/ingredients/controllers/ingredients-moves.controller';
import { IngredientBrandMoveService } from '@api/collections/ingredients/services/ingredient-brand-move.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { AssignedBrandsGuard } from '@api/helpers/guards/assigned-brands/assigned-brands.guard';
import { BrandLimitInterceptor } from '@api/helpers/interceptors/brand-limit/brand-limit.interceptor';
import { assertRequestWithinKeyBrands } from '@api/helpers/utils/auth/assert-within-key-brands.util';
import { CacheService } from '@api/services/cache/cache.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ApiKeyScope,
  AssetScope,
  IngredientCategory,
  IngredientStatus,
  MemberRole,
  PersonaAvailabilityMode,
} from '@genfeedai/contracts';
import {
  MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY,
  MCP_OAUTH_SESSION_KIND,
} from '@genfeedai/contracts/constants';
import { PrismaClient } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import {
  type CallHandler,
  type CanActivate,
  type ExecutionContext,
  type INestApplication,
  Injectable,
  type NestInterceptor,
  ValidationPipe,
} from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { Observable } from 'rxjs';
import request from 'supertest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

/**
 * Library moves over HTTP against PostgreSQL, for members and keys that work
 * in some brands only. The controller, guards, brand limit, services and
 * tenant-guarded client are the real ones; only authentication is a stand-in.
 */
describe.skipIf(!connectionString)('Library moves over HTTP', () => {
  const raw = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const orgA = randomUUID();
  const orgB = randomUUID();
  const [brandA1, brandA2, brandB1, brandB2] = Array.from({ length: 4 }, () =>
    randomUUID(),
  );
  const editor = randomUUID();
  const owner = randomUUID();
  const viewer = randomUUID();
  const unassigned = randomUUID();
  const users = [editor, owner, viewer, unassigned];
  const ownerKey = randomUUID();
  const editorKey = randomUUID();
  const editorLimitedKey = randomUUID();
  const postId = randomUUID();
  const tagA2 = randomUUID();
  const promptA2 = randomUUID();

  const session = (userId: string): AuthenticatedUser =>
    ({
      brandId: brandA1,
      id: userId,
      organizationId: orgA,
      userId,
    }) as AuthenticatedUser;
  const keySession = (
    userId: string,
    apiKeyId: string,
    allowedBrandIds?: string[],
  ): AuthenticatedUser => ({
    ...session(userId),
    ...(allowedBrandIds ? { allowedBrandIds, sharedCharactersIn: orgA } : {}),
    apiKeyId,
    isApiKey: true,
    scopes: [ApiKeyScope.IMAGES_UPDATE],
  });
  const actors: Record<string, AuthenticatedUser> = {
    editor: session(editor),
    editorKey: keySession(editor, editorKey),
    editorLimitedKey: keySession(editor, editorLimitedKey, [brandA1]),
    owner: session(owner),
    ownerKey: keySession(owner, ownerKey, [brandA1]),
    unassigned: session(unassigned),
    viewer: session(viewer),
  };
  type Actor = keyof typeof actors;

  let guarded: PrismaService;
  let app: INestApplication;
  let assetIds: string[] = [];

  /** Signs the caller in and holds a limited key the way its own guard does. */
  @Injectable()
  class HeaderAuthGuard implements CanActivate {
    async canActivate(context: ExecutionContext): Promise<boolean> {
      const req = context.switchToHttp().getRequest();
      const user = actors[req.headers['x-actor']];
      req.user = user;
      const allowed = user.allowedBrandIds;
      if (allowed) {
        await assertRequestWithinKeyBrands(
          req,
          { brandIds: allowed, sharedCharactersIn: orgA },
          (ids, usable) =>
            findRecordOutsideBrands(guarded, orgA, allowed, ids, usable),
        );
      }
      return true;
    }
  }

  @Injectable()
  class TenantInterceptor implements NestInterceptor {
    intercept(
      _context: ExecutionContext,
      next: CallHandler,
    ): Observable<unknown> {
      return new Observable((subscriber) =>
        runWithTenantContext({ organizationId: orgA }, () =>
          next.handle().subscribe(subscriber),
        ),
      );
    }
  }

  const move = (actor: Actor, ids: string[], targetBrandId: string) =>
    request(app.getHttpServer())
      .post('/ingredients/moves')
      .set('x-actor', actor)
      .send({ ids, targetBrandId });

  const targetBrands = async (actor: Actor): Promise<string[]> => {
    const response = await request(app.getHttpServer())
      .get('/ingredients/moves/targets')
      .set('x-actor', actor)
      .expect(200);
    return response.body.organizations
      .flatMap((organization: { brands: Array<{ id: string }> }) =>
        organization.brands.map((brand) => brand.id),
      )
      .sort();
  };

  const asset = async (
    brandId: string | null,
    data: { promptId?: string; tagId?: string; userId?: string } = {},
  ): Promise<string> => {
    const { tagId, ...fields } = data;
    const { id } = await raw.ingredient.create({
      data: {
        brandId,
        category: IngredientCategory.IMAGE,
        organizationId: orgA,
        scope: AssetScope.ORGANIZATION,
        status: IngredientStatus.GENERATED,
        userId: owner,
        ...fields,
        ...(tagId ? { tags: { connect: [{ id: tagId }] } } : {}),
      },
      select: { id: true },
    });
    assetIds.push(id);
    return id;
  };
  const read = (id: string) =>
    raw.ingredient.findUniqueOrThrow({
      select: {
        brandId: true,
        organizationId: true,
        prompt: { select: { brandId: true, original: true } },
        tags: { select: { id: true } },
      },
      where: { id },
    });

  beforeAll(async () => {
    vi.stubEnv('GENFEED_CLOUD', '1');
    guarded = new PrismaService(
      asConfigService({
        get: (key: string) =>
          ({ DATABASE_URL: connectionString, GENFEED_CLOUD: '1' })[
            key as 'DATABASE_URL' | 'GENFEED_CLOUD'
          ],
        mediaUrlConfig: { cdnUrl: 'https://cdn.test' },
      }),
    );
    const logger = createMockLogger();

    await raw.user.createMany({
      data: users.map((id) => ({ handle: id, id })),
    });
    await raw.organization.createMany({
      data: [orgA, orgB].map((id) => ({
        id,
        label: id,
        slug: id,
        userId: owner,
      })),
    });
    await raw.brand.createMany({
      data: [
        { id: brandA1, organizationId: orgA },
        { id: brandA2, organizationId: orgA },
        { id: brandB1, organizationId: orgB },
        { id: brandB2, organizationId: orgB },
      ].map((brand) => ({
        ...brand,
        label: brand.id,
        slug: brand.id,
        userId: owner,
      })),
    });
    const member = async (
      userId: string,
      organizationId: string,
      key: MemberRole,
      brandIds: string[],
    ) => {
      // Roles are shared reference rows: upserted, never deleted.
      const role = await raw.role.upsert({
        create: { key, label: key },
        update: {},
        where: { key },
      });
      await raw.member.create({
        data: {
          brands: { connect: brandIds.map((id) => ({ id })) },
          currentBrand: {
            connect: { id: organizationId === orgA ? brandA1 : brandB1 },
          },
          isActive: true,
          organization: { connect: { id: organizationId } },
          role: { connect: { id: role.id } },
          roleKey: key,
          user: { connect: { id: userId } },
        },
      });
    };
    await member(owner, orgA, MemberRole.OWNER, []);
    await member(owner, orgB, MemberRole.OWNER, []);
    await member(editor, orgA, MemberRole.CREATOR, [brandA1]);
    await member(editor, orgB, MemberRole.CREATOR, [brandB1]);
    await member(viewer, orgA, MemberRole.USER, [brandA1]);
    await member(unassigned, orgA, MemberRole.CREATOR, []);
    const switchable = {
      kind: MCP_OAUTH_SESSION_KIND,
      mcpAccessMode: 'standard',
      resource: 'https://mcp.genfeed.ai/mcp',
      [MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY]: true,
    };
    await raw.apiKey.createMany({
      data: [
        {
          id: ownerKey,
          metadata: { ...switchable, allowedBrandIds: [brandA1] },
          userId: owner,
        },
        { id: editorKey, metadata: switchable, userId: editor },
        {
          id: editorLimitedKey,
          metadata: { ...switchable, allowedBrandIds: [brandA1] },
          userId: editor,
        },
      ].map((key) => ({
        ...key,
        key: key.id,
        label: 'Move test',
        organizationId: orgA,
        scopes: [ApiKeyScope.IMAGES_UPDATE],
      })),
    });
    await raw.tag.create({
      data: { brandId: brandA2, id: tagA2, label: 'a2', organizationId: orgA },
    });
    await raw.prompt.create({
      data: {
        brandId: brandA2,
        id: promptA2,
        organizationId: orgA,
        original: 'A padel rally',
        userId: owner,
      },
    });

    const module = await Test.createTestingModule({
      controllers: [IngredientsMovesController],
      providers: [
        BrandAccessService,
        IngredientBrandMoveService,
        { provide: PrismaService, useValue: guarded },
        { provide: LoggerService, useValue: logger },
        {
          provide: MembersService,
          useValue: new MembersService(guarded, logger, {} as never),
        },
        {
          provide: CacheService,
          useValue: { invalidateByTags: async () => 0 },
        },
        { provide: APP_GUARD, useClass: HeaderAuthGuard },
        { provide: APP_GUARD, useClass: AssignedBrandsGuard },
        { provide: APP_INTERCEPTOR, useClass: TenantInterceptor },
        { provide: APP_INTERCEPTOR, useClass: BrandLimitInterceptor },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.init();
  });

  beforeEach(() => {
    // Brand access checks membership on Cloud only; the unit setup unstubs
    // env after every test, so stub it again for each one.
    vi.stubEnv('GENFEED_CLOUD', '1');
    assetIds = [];
  });

  afterEach(async () => {
    await raw.postIngredient.deleteMany({
      where: { ingredientId: { in: assetIds } },
    });
    await raw.post.deleteMany({ where: { id: postId } });
    await raw.persona.deleteMany({ where: { organizationId: orgA } });
    await raw.ingredient.deleteMany({ where: { id: { in: assetIds } } });
    await raw.prompt.deleteMany({
      where: { id: { not: promptA2 }, userId: owner },
    });
  });

  afterAll(async () => {
    const inOrganizations = { organizationId: { in: [orgA, orgB] } };
    await app?.close();
    await raw.prompt.deleteMany({ where: inOrganizations });
    await raw.tag.deleteMany({ where: inOrganizations });
    await raw.apiKey.deleteMany({ where: inOrganizations });
    await raw.member.deleteMany({ where: inOrganizations });
    await raw.brand.deleteMany({ where: inOrganizations });
    await raw.organization.deleteMany({ where: { id: { in: [orgA, orgB] } } });
    await raw.user.deleteMany({ where: { id: { in: users } } });
    await raw.$disconnect();
    await guarded?.$disconnect();
  });

  describe('a key limited to one brand', () => {
    it('is offered its own brand only', async () => {
      await expect(targetBrands('ownerKey')).resolves.toEqual([brandA1]);
    });

    it.each([
      ['of this organization', brandA2],
      ['of another organization', brandB1],
    ])('cannot name a brand %s', async (_label, targetBrandId) => {
      const id = await asset(brandA1);

      const response = await move('ownerKey', [id], targetBrandId);

      expect([403, 404]).toContain(response.status);
      await expect(read(id)).resolves.toMatchObject({
        brandId: brandA1,
        organizationId: orgA,
      });
    });

    it('cannot take an item out of a brand it does not have', async () => {
      const id = await asset(brandA2);

      await move('ownerKey', [id], brandA1).expect(404);

      await expect(read(id)).resolves.toMatchObject({ brandId: brandA2 });
    });
  });

  it.each(['ownerKey', 'editorLimitedKey'] as const)(
    'keeps an item that has no brand out of reach of %s',
    async (actor) => {
      const id = await asset(null);

      const response = await move(actor, [id], brandA1).expect(200);

      expect(response.body).toMatchObject({
        moved: [],
        refused: [{ id, reason: 'not_found' }],
      });
      await expect(read(id)).resolves.toMatchObject({ brandId: null });
    },
  );

  // An unlimited key of a limited member follows the member.
  describe.each(['editor', 'editorKey'] as const)('a limited %s', (actor) => {
    it('moves their own item out of their brand, also to another organization', async () => {
      const id = await asset(brandA1, { userId: editor });

      const response = await move(actor, [id], brandB1).expect(200);

      expect(response.body).toMatchObject({
        moved: [{ brandId: brandB1, id, organizationId: orgB }],
        refused: [],
      });
      await expect(read(id)).resolves.toMatchObject({
        brandId: brandB1,
        organizationId: orgB,
      });
    });

    it('cannot take an item out of a brand they do not have', async () => {
      const id = await asset(brandA2);

      await move(actor, [id], brandB1).expect(404);

      await expect(read(id)).resolves.toMatchObject({
        brandId: brandA2,
        organizationId: orgA,
      });
    });

    it('moves nothing when one item of several is out of reach', async () => {
      const own = await asset(brandA1);
      const other = await asset(brandA2);

      await move(actor, [own, other], brandB1).expect(404);

      await expect(read(own)).resolves.toMatchObject({ brandId: brandA1 });
      await expect(read(other)).resolves.toMatchObject({ brandId: brandA2 });
    });

    it('leaves a shared item to its creator and the admins', async () => {
      const id = await asset(brandA1);

      const response = await move(actor, [id], brandB1).expect(200);

      expect(response.body).toMatchObject({
        moved: [],
        refused: [{ id, reason: 'not_editable' }],
      });
      await expect(read(id)).resolves.toMatchObject({ brandId: brandA1 });
    });

    it('moves their own item that has no brand', async () => {
      const id = await asset(null, { userId: editor });

      await move(actor, [id], brandA1).expect(200);

      await expect(read(id)).resolves.toMatchObject({ brandId: brandA1 });
    });

    it('is offered exactly the brands a move accepts', async () => {
      const offered = await targetBrands(actor);
      const accepted: string[] = [];
      for (const brandId of [brandA1, brandA2, brandB1, brandB2]) {
        const id = await asset(null, { userId: editor });
        const response = await move(actor, [id], brandId);
        if (response.status === 200 && response.body.moved.length === 1) {
          accepted.push(brandId);
        } else {
          expect([403, 404]).toContain(response.status);
          await expect(read(id)).resolves.toMatchObject({ brandId: null });
        }
      }

      expect(offered).toEqual([brandA1, brandB1].sort());
      expect(accepted.sort()).toEqual(offered);
    });
  });

  it("leaves a shared character's picture with its brand when a limited member moves it", async () => {
    const id = await asset(brandA2);
    await raw.persona.create({
      data: {
        availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
        avatarIngredientId: id,
        brandId: brandA2,
        handle: 'shared',
        label: 'Shared character',
        organizationId: orgA,
        userId: owner,
      },
    });

    const response = await move('editor', [id], brandA1).expect(200);

    expect(response.body).toMatchObject({
      moved: [],
      refused: [{ id, reason: 'not_found' }],
    });
    await expect(read(id)).resolves.toMatchObject({
      brandId: brandA2,
      organizationId: orgA,
    });
  });

  it('tells a limited member an item is in use by a post of a brand they do not have', async () => {
    const id = await asset(null, { userId: editor });
    await raw.post.create({
      data: {
        brandId: brandA2,
        description: 'Padel highlights',
        id: postId,
        organizationId: orgA,
        userId: owner,
      },
    });
    await raw.postIngredient.create({
      data: { ingredientId: id, organizationId: orgA, position: 0, postId },
    });

    const response = await move('editor', [id], brandA1).expect(200);

    expect(response.body).toMatchObject({
      moved: [],
      refused: [{ id, reason: 'used_by_post' }],
    });
    await expect(read(id)).resolves.toMatchObject({ brandId: null });
  });

  it('takes the prompt along and drops the tag when both are of another brand', async () => {
    const id = await asset(brandA1, {
      promptId: promptA2,
      tagId: tagA2,
      userId: editor,
    });

    const response = await move('editor', [id], brandB1).expect(200);

    expect(response.body.moved).toMatchObject([{ droppedTagIds: [tagA2], id }]);
    await expect(read(id)).resolves.toEqual({
      brandId: brandB1,
      organizationId: orgB,
      prompt: { brandId: brandB1, original: 'A padel rally' },
      tags: [],
    });
  });

  it('offers no brand to a member who cannot move items', async () => {
    const id = await asset(null);

    await expect(targetBrands('viewer')).resolves.toEqual([]);
    await move('viewer', [id], brandA1).expect(403);
  });

  it('tells a member without a brand to ask for one, and moves nothing', async () => {
    const id = await asset(brandA1);

    const targets = await request(app.getHttpServer())
      .get('/ingredients/moves/targets')
      .set('x-actor', 'unassigned')
      .expect(403);
    expect(targets.body.message).toContain('No brand is assigned to you');
    await move('unassigned', [id], brandA2).expect(403);
    await expect(read(id)).resolves.toMatchObject({ brandId: brandA1 });
  });

  it('leaves an owner every brand of their organizations', async () => {
    const id = await asset(brandA2);

    await expect(targetBrands('owner')).resolves.toEqual(
      [brandA1, brandA2, brandB1, brandB2].sort(),
    );
    await move('owner', [id], brandB2).expect(200);
    await expect(read(id)).resolves.toMatchObject({
      brandId: brandB2,
      organizationId: orgB,
    });
  });
});
