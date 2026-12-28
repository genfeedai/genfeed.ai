import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { findRecordOutsideBrands } from '@api/collections/api-keys/utils/find-record-outside-brands.util';
import { LibraryElementsController } from '@api/collections/library-elements/controllers/library-elements.controller';
import { LibraryElementsService } from '@api/collections/library-elements/services/library-elements.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { PersonaReferencesController } from '@api/collections/personas/controllers/persona-references.controller';
import { PersonasController } from '@api/collections/personas/controllers/personas.controller';
import { CharacterOwnershipService } from '@api/collections/personas/services/character-ownership.service';
import { PersonaGrantReadService } from '@api/collections/personas/services/persona-grant-read.service';
import { PersonaReferencesService } from '@api/collections/personas/services/persona-references.service';
import { PersonasService } from '@api/collections/personas/services/personas.service';
import { ApiKeyAuthGuard } from '@api/helpers/guards/api-key/api-key.guard';
import { AssignedBrandsGuard } from '@api/helpers/guards/assigned-brands/assigned-brands.guard';
import { BrandLimitInterceptor } from '@api/helpers/interceptors/brand-limit/brand-limit.interceptor';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ApiKeyScope,
  IngredientCategory,
  IngredientStatus,
  MemberRole,
  PersonaAvailabilityMode,
} from '@genfeedai/contracts';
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
import { APP_GUARD, APP_INTERCEPTOR, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { Observable } from 'rxjs';
import request from 'supertest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

const { ALL_BRANDS, OWNING_BRAND } = PersonaAvailabilityMode;

/**
 * Character and Library element routes over HTTP against PostgreSQL, for a
 * member who works in brand B only and for an owner. Controllers, guards, brand
 * limit and services are the real ones; authentication is a stand-in.
 */
describe.skipIf(!connectionString)('character routes over HTTP', () => {
  const raw = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const [org, brandA, brandB, owner, member] = Array.from({ length: 5 }, () =>
    randomUUID(),
  );
  const persona: Record<string, string> = {};
  const element: Record<string, string> = {};
  const image: Record<string, string> = {};
  const users: Record<string, string> = { member, owner };
  /** An owner's key limited to brand B. */
  const ownerKey = {
    allowedIps: [],
    id: randomUUID(),
    metadata: { allowedBrandIds: [brandB] },
    organizationId: org,
    scopes: [ApiKeyScope.ADMIN],
    userId: owner,
  };
  /** The key lookups; the guard that reads them is the real one. */
  const apiKeys = {
    canSwitchOrganizations: () => false,
    checkRateLimit: async () => ({ allowed: true }),
    findByKey: async () => ownerKey,
    findRecordOutsideBrands: (
      ...args: Parameters<ApiKeysService['findRecordOutsideBrands']>
    ) => findRecordOutsideBrands(db, ...args),
    hasScope: (key: typeof ownerKey, scope: ApiKeyScope) =>
      key.scopes.includes(scope),
    isActiveMember: async () => true,
    isIpAllowed: () => true,
    isMcpOAuthSession: () => false,
    readMcpAccessMode: () => undefined,
    resolveActionOrigin: () => undefined,
    resolveEffectiveOrganizationId: async () => org,
    resolveLiveAllowedBrandIds: async () => [brandB],
    resolveValidDefaultBrandId: async () => undefined,
    updateLastUsed: async () => undefined,
  };

  let db: PrismaService;
  let app: INestApplication;

  @Injectable()
  class HeaderAuthGuard implements CanActivate {
    canActivate(context: ExecutionContext): boolean | Promise<boolean> {
      const req = context.switchToHttp().getRequest();
      if (req.headers.authorization) {
        return new ApiKeyAuthGuard(
          apiKeys as unknown as ApiKeysService,
          new Reflector(),
        ).canActivate(context);
      }
      const userId = users[req.headers['x-actor']];
      req.user = {
        brandId: brandB,
        id: userId,
        organizationId: org,
        userId,
      } as AuthenticatedUser;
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
        runWithTenantContext({ organizationId: org }, () =>
          next.handle().subscribe(subscriber),
        ),
      );
    }
  }

  const call = (
    actor: 'member' | 'owner' | 'ownerKey',
    method: 'delete' | 'get' | 'patch' | 'post' | 'put',
    path: string,
  ) => {
    const sent = request(app.getHttpServer())[method](path);
    return actor === 'ownerKey'
      ? sent.set('authorization', 'Bearer gf_test')
      : sent.set('x-actor', actor);
  };

  const handles = (body: { data: { attributes: { handle: string } }[] }) =>
    body.data.map((row) => row.attributes.handle).sort();

  const createImage = async (name: string, brandId: string) => {
    image[name] = randomUUID();
    await raw.ingredient.create({
      data: {
        brandId,
        category: IngredientCategory.IMAGE,
        id: image[name],
        organizationId: org,
        status: IngredientStatus.GENERATED,
        userId: member,
      },
    });
  };
  const create = async (
    handle: string,
    brandId: string,
    availabilityMode: PersonaAvailabilityMode,
  ) => {
    await createImage(handle, brandId);
    const fields = {
      availabilityMode,
      brandId,
      label: handle,
      organizationId: org,
      userId: member,
    };
    persona[handle] = randomUUID();
    element[handle] = randomUUID();
    await raw.persona.create({
      data: {
        ...fields,
        avatarIngredientId: image[handle],
        handle,
        id: persona[handle],
      },
    });
    await raw.personaReference.create({
      data: {
        ingredientId: image[handle],
        organizationId: org,
        personaId: persona[handle],
        position: 0,
      },
    });
    await raw.libraryElement.create({
      data: {
        ...fields,
        handle: `el-${handle}`,
        id: element[handle],
        type: 'LOCATION',
      },
    });
  };

  beforeAll(async () => {
    vi.stubEnv('GENFEED_CLOUD', '1');
    db = new PrismaService(
      asConfigService({
        get: (key: string) =>
          ({ DATABASE_URL: connectionString, GENFEED_CLOUD: '1' })[
            key as 'DATABASE_URL' | 'GENFEED_CLOUD'
          ],
        mediaUrlConfig: { cdnUrl: 'https://cdn.test' },
      }),
    );
    await raw.user.createMany({
      data: [owner, member].map((id) => ({ handle: id, id })),
    });
    await raw.organization.create({
      data: { id: org, label: org, slug: org, userId: owner },
    });
    await raw.brand.createMany({
      data: [
        { id: brandA, label: 'Secret brand' },
        { id: brandB, label: 'Own brand' },
      ].map((brand) => ({
        ...brand,
        organizationId: org,
        slug: brand.id,
        userId: owner,
      })),
    });
    for (const [userId, key, brandIds] of [
      [owner, MemberRole.OWNER, []],
      [member, MemberRole.CREATOR, [brandB]],
    ] as const) {
      // Roles are shared reference rows: upserted, never deleted.
      const role = await raw.role.upsert({
        create: { key, label: key },
        update: {},
        where: { key },
      });
      await raw.member.create({
        data: {
          brands: { connect: brandIds.map((id) => ({ id })) },
          currentBrand: { connect: { id: brandB } },
          isActive: true,
          organization: { connect: { id: org } },
          role: { connect: { id: role.id } },
          roleKey: key,
          user: { connect: { id: userId } },
        },
      });
    }
    await raw.apiKey.create({
      data: {
        id: ownerKey.id,
        key: ownerKey.id,
        label: 'Limited key',
        metadata: ownerKey.metadata,
        organizationId: org,
        scopes: ownerKey.scopes,
        userId: owner,
      },
    });
    // The member made all of these, so only their brands decide.
    await create('hidden', brandA, OWNING_BRAND);
    await create('shared', brandA, ALL_BRANDS);
    await create('own', brandB, OWNING_BRAND);
    await createImage('sheet', brandB);

    const logger = createMockLogger();
    const module = await Test.createTestingModule({
      controllers: [
        PersonaReferencesController,
        PersonasController,
        LibraryElementsController,
      ],
      providers: [
        BrandAccessService,
        CharacterOwnershipService,
        LibraryElementsService,
        PersonaGrantReadService,
        PersonaReferencesService,
        PersonasService,
        { provide: PrismaService, useValue: db },
        { provide: LoggerService, useValue: logger },
        {
          provide: MembersService,
          useValue: new MembersService(db, logger, {} as never),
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
    // The unit setup unstubs env after every test; access is Cloud only.
    vi.stubEnv('GENFEED_CLOUD', '1');
  });

  afterAll(async () => {
    const inOrganization = { organizationId: org };
    await app?.close();
    await raw.personaReference.deleteMany({ where: inOrganization });
    await raw.libraryElementReference.deleteMany({ where: inOrganization });
    await raw.libraryElement.deleteMany({ where: inOrganization });
    await raw.ingredient.updateMany({
      data: { personaId: null },
      where: inOrganization,
    });
    await raw.persona.deleteMany({ where: inOrganization });
    await raw.ingredient.deleteMany({ where: inOrganization });
    await raw.apiKey.deleteMany({ where: inOrganization });
    await raw.member.deleteMany({ where: inOrganization });
    await raw.brand.deleteMany({ where: inOrganization });
    await raw.organization.deleteMany({ where: { id: org } });
    await raw.user.deleteMany({ where: { id: { in: [owner, member] } } });
    await db?.$disconnect();
    await raw.$disconnect();
  });

  it.each(['/personas', '/personas?allBrands=true'])(
    'lists the characters a member can use on %s, without naming the other brand',
    async (path) => {
      const response = await call('member', 'get', path).expect(200);

      expect(handles(response.body)).toEqual(['own', 'shared']);
      expect(response.text).not.toContain('Secret brand');
    },
  );

  it('lists the elements a member can use, without naming the other brand', async () => {
    const response = await call('member', 'get', '/library-elements').expect(
      200,
    );

    expect(handles(response.body)).toEqual([
      'el-own',
      'el-shared',
      'own',
      'shared',
    ]);
    expect(response.text).not.toContain('Secret brand');
  });

  it('reads the pictures of a shared character and not of a hidden one', async () => {
    const shared = await call(
      'member',
      'get',
      `/personas/${persona.shared}/references`,
    ).expect(200);
    expect(shared.body.data).toEqual([
      { ingredientId: image.shared, position: 0 },
    ]);

    await call(
      'member',
      'get',
      `/personas/${persona.hidden}/references`,
    ).expect(404);
  });

  it('says nothing about a hidden character that uses a picture', async () => {
    const response = await call('member', 'post', '/personas/reference-usage')
      .send({ ingredientIds: [image.own, image.shared] })
      .expect(200);

    expect(
      response.body.data.map(
        (row: { characters: { handle: string }[] }) => row.characters[0].handle,
      ),
    ).toEqual(['own', 'shared']);
    await call('member', 'post', '/personas/reference-usage')
      .send({ ingredientIds: [image.hidden] })
      .expect(404);
  });

  it.each(['hidden', 'shared'])(
    'changes and deletes nothing of the %s character of another brand',
    async (name) => {
      for (const path of [
        `/personas/${persona[name]}`,
        `/library-elements/${element[name]}`,
      ]) {
        const edited = await call('member', 'patch', path).send({
          label: 'Renamed',
        });
        const removed = await call('member', 'delete', path);
        expect([403, 404]).toContain(edited.status);
        expect([403, 404]).toContain(removed.status);
      }
      const where = { label: name, organizationId: org };
      const live = { ...where, isDeleted: false };
      await expect(raw.persona.count({ where: live })).resolves.toBe(1);
      await expect(raw.libraryElement.count({ where: live })).resolves.toBe(1);
    },
  );

  it('still lets a member make, edit and delete characters of their brand', async () => {
    const made = await call('member', 'post', '/personas/from-sheet').send({
      assetId: image.sheet,
      handle: 'fresh',
      label: 'Fresh',
    });
    expect(made.status).toBe(201);
    const { id } = made.body.data;

    await call('member', 'patch', `/personas/${id}`)
      .send({ label: 'Fresher' })
      .expect(200);
    await expect(
      raw.persona.findUniqueOrThrow({ where: { id } }),
    ).resolves.toMatchObject({ brandId: brandB, label: 'Fresher' });

    await call('member', 'delete', `/personas/${id}`).expect(200);
    await expect(
      raw.persona.findUniqueOrThrow({ where: { id } }),
    ).resolves.toMatchObject({ isDeleted: true });
  });

  describe('changing the pictures of a character', () => {
    const partnerOrg = randomUUID();
    const partnerBrand = randomUUID();
    const granted = randomUUID();
    const partnerImage = randomUUID();

    beforeAll(async () => {
      await raw.organization.create({
        data: {
          id: partnerOrg,
          label: 'Partner',
          slug: partnerOrg,
          userId: owner,
        },
      });
      await raw.brand.create({
        data: {
          id: partnerBrand,
          label: 'Partner brand',
          organizationId: partnerOrg,
          slug: partnerBrand,
          userId: owner,
        },
      });
      await raw.ingredient.create({
        data: {
          brandId: partnerBrand,
          category: IngredientCategory.IMAGE,
          id: partnerImage,
          organizationId: partnerOrg,
          status: IngredientStatus.GENERATED,
          userId: owner,
        },
      });
      await raw.persona.create({
        data: {
          availabilityMode: ALL_BRANDS,
          avatarIngredientId: partnerImage,
          brandId: partnerBrand,
          handle: 'granted',
          id: granted,
          label: 'granted',
          organizationId: partnerOrg,
          userId: owner,
        },
      });
      await raw.personaGrant.create({
        data: {
          grantedByUserId: owner,
          ownerOrganizationId: partnerOrg,
          personaId: granted,
          recipientOrganizationId: org,
        },
      });
    });

    afterAll(async () => {
      const inPartner = { organizationId: partnerOrg };
      await raw.personaGrant.deleteMany({
        where: { ownerOrganizationId: partnerOrg },
      });
      await raw.personaReference.deleteMany({ where: inPartner });
      await raw.persona.deleteMany({ where: inPartner });
      await raw.ingredient.deleteMany({ where: inPartner });
      await raw.brand.deleteMany({ where: inPartner });
      await raw.organization.deleteMany({ where: { id: partnerOrg } });
    });

    const pictureIds = (response: request.Response) =>
      response.body.data.map(
        (item: { ingredientId: string }) => item.ingredientId,
      );
    const storedIds = async (personaId: string) =>
      (
        await raw.personaReference.findMany({
          orderBy: { position: 'asc' },
          where: { personaId },
        })
      ).map((row) => row.ingredientId);

    it('adds, reorders and removes, and keeps the removed image in the Library', async () => {
      await createImage('second', brandB);
      await createImage('third', brandB);
      const path = `/personas/${persona.own}/references`;

      const added = await call('member', 'post', path)
        .send({
          brandId: brandB,
          ingredientIds: [image.second, image.third],
        })
        .expect(201);
      expect(pictureIds(added)).toEqual([image.own, image.second, image.third]);

      const order = [image.third, image.own, image.second];
      const reordered = await call('member', 'put', path)
        .send({ brandId: brandB, ingredientIds: order })
        .expect(200);
      expect(pictureIds(reordered)).toEqual(order);
      await expect(
        raw.persona.findUniqueOrThrow({ where: { id: persona.own } }),
      ).resolves.toMatchObject({ avatarIngredientId: image.third });

      const removed = await call(
        'member',
        'delete',
        `${path}/${image.third}?brandId=${brandB}`,
      ).expect(200);
      expect(pictureIds(removed)).toEqual([image.own, image.second]);
      await expect(storedIds(persona.own)).resolves.toEqual([
        image.own,
        image.second,
      ]);
      await expect(
        raw.ingredient.findUniqueOrThrow({ where: { id: image.third } }),
      ).resolves.toMatchObject({ isDeleted: false });

      await call('member', 'delete', `${path}/${image.second}`).expect(200);
      await call('member', 'delete', `${path}/${image.own}`).expect(422);
      await expect(storedIds(persona.own)).resolves.toEqual([image.own]);
    });

    it('acts in the brand the caller names, not the active one', async () => {
      await createImage('ownerExtra', brandA);
      const path = `/personas/${persona.shared}/references`;
      const body = { ingredientIds: [image.ownerExtra] };

      await call('owner', 'post', path).send(body).expect(422);
      const added = await call('owner', 'post', path)
        .send({ ...body, brandId: brandA })
        .expect(201);
      expect(pictureIds(added)).toEqual([image.shared, image.ownerExtra]);
      await call(
        'owner',
        'delete',
        `${path}/${image.ownerExtra}?brandId=${brandA}`,
      ).expect(200);
    });

    it('refuses a hidden character, another brand and another organization', async () => {
      const body = { ingredientIds: [image.sheet] };
      for (const [path, brandId] of [
        [`/personas/${persona.hidden}/references`, brandB],
        [`/personas/${persona.own}/references`, brandA],
        [`/personas/${persona.own}/references`, randomUUID()],
        [`/personas/${randomUUID()}/references`, brandB],
      ]) {
        const refused = await call('member', 'post', path).send({
          ...body,
          brandId,
        });
        expect([403, 404]).toContain(refused.status);
      }
      await expect(storedIds(persona.own)).resolves.toEqual([image.own]);
      await expect(storedIds(persona.hidden)).resolves.toEqual([image.hidden]);
    });

    // The guards answer, before the character is read: the member made the
    // hidden character, and an owner may edit a shared one.
    it.each([
      ['a member', 'member', 'hidden'],
      ['a key limited to some brands', 'ownerKey', 'shared'],
    ] as const)(
      'answers not found when %s names a brand outside theirs',
      async (_label, actor, character) => {
        const id = persona[character];
        const path = `/personas/${id}/references`;
        const before = await storedIds(id);
        await createImage(`outside-${actor}`, brandA);

        for (const refused of [
          await call(actor, 'post', path).send({
            brandId: brandA,
            ingredientIds: [image[`outside-${actor}`]],
          }),
          await call(actor, 'put', path).send({
            brandId: brandA,
            ingredientIds: before,
          }),
          await call(actor, 'delete', `${path}/${before[0]}?brandId=${brandA}`),
        ]) {
          expect(refused.status).toBe(404);
          expect(refused.body.detail).toBe('Brand not found');
        }
        await expect(storedIds(id)).resolves.toEqual(before);
      },
    );

    it('lets the limited key change a shared character of its own brand', async () => {
      const where = { id: persona.own };
      const path = `/personas/${persona.own}/references`;
      await raw.persona.update({
        data: { availabilityMode: ALL_BRANDS },
        where,
      });

      const added = await call('ownerKey', 'post', path)
        .send({ brandId: brandB, ingredientIds: [image.sheet] })
        .expect(201);
      expect(pictureIds(added)).toEqual([image.own, image.sheet]);
      await call(
        'ownerKey',
        'delete',
        `${path}/${image.sheet}?brandId=${brandB}`,
      ).expect(200);

      await raw.persona.update({
        data: { availabilityMode: OWNING_BRAND },
        where,
      });
    });

    it('keeps a character another organization granted use-only, even for an owner', async () => {
      const path = `/personas/${granted}/references`;
      await call('owner', 'post', path)
        .send({ brandId: brandB, ingredientIds: [image.sheet] })
        .expect(404);
      await call('owner', 'put', path)
        .send({ brandId: brandB, ingredientIds: [partnerImage] })
        .expect(404);
      await call(
        'owner',
        'delete',
        `${path}/${partnerImage}?brandId=${brandB}`,
      ).expect(404);
      await expect(
        raw.persona.findUniqueOrThrow({ where: { id: granted } }),
      ).resolves.toMatchObject({ avatarIngredientId: partnerImage });
      await expect(storedIds(granted)).resolves.toEqual([]);
    });
  });

  it('still shows an owner every brand and its name', async () => {
    const response = await call(
      'owner',
      'get',
      '/personas?allBrands=true',
    ).expect(200);

    expect(handles(response.body)).toEqual(['hidden', 'own', 'shared']);
    expect(response.text).toContain('Secret brand');
    const elements = await call('owner', 'get', '/library-elements').expect(
      200,
    );
    expect(elements.text).toContain('Secret brand');
  });
});
