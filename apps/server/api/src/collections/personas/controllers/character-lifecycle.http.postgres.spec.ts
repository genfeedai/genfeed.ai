import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { CharacterLifecycleController } from '@api/collections/personas/controllers/character-lifecycle.controller';
import { PersonasController } from '@api/collections/personas/controllers/personas.controller';
import { CharacterLifecycleService } from '@api/collections/personas/services/character-lifecycle.service';
import { CharacterOwnershipService } from '@api/collections/personas/services/character-ownership.service';
import { PersonaGrantReadService } from '@api/collections/personas/services/persona-grant-read.service';
import { PersonaReferencesService } from '@api/collections/personas/services/persona-references.service';
import { PersonasService } from '@api/collections/personas/services/personas.service';
import { BrandLimitInterceptor } from '@api/helpers/interceptors/brand-limit/brand-limit.interceptor';
import { runWithTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  IngredientCategory,
  IngredientStatus,
  MemberRole,
  PersonaAvailabilityMode,
  PostStatus,
} from '@genfeedai/contracts';
import { MAX_CHARACTER_REFERENCES } from '@genfeedai/contracts/constants';
import { PrismaClient } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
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

const { ALL_BRANDS, SELECTED_BRANDS } = PersonaAvailabilityMode;

/**
 * One character per person, over HTTP against PostgreSQL. Controllers, brand
 * limit and services are the real ones; authentication is a stand-in.
 */
describe.skipIf(!connectionString)('character usage, merge and delete', () => {
  const raw = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const [org, brandA, brandB, owner, member, colleague, otherOrg, otherBrand] =
    Array.from({ length: 8 }, () => randomUUID());
  let db: PrismaService;
  let app: INestApplication;
  let personas: PersonasService;

  @Injectable()
  class HeaderAuthGuard implements CanActivate {
    // The brands a member is held to, as the real guard reads them.
    async canActivate(context: ExecutionContext): Promise<boolean> {
      const req = context.switchToHttp().getRequest();
      const id = req.headers['x-actor'];
      const limit = await runWithTenantContext({ organizationId: org }, () =>
        new BrandAccessService(db).assignedBrandLimit({
          organizationId: org,
          userId: id,
        }),
      );
      // An API key keeps to its brands, whoever made it.
      const keyBrand = req.headers['x-key-brand'];
      req.user = {
        ...(keyBrand
          ? { allowedBrandIds: [keyBrand], sharedCharactersIn: org }
          : {}),
        ...(limit
          ? {
              allowedBrandIds: [...limit.brandIds],
              sharedCharactersIn: limit.sharedCharactersIn,
            }
          : {}),
        brandId: brandB,
        id,
        isSuperAdmin: Boolean(req.headers['x-open-organization']),
        organizationId: org,
        userId: id,
      } as AuthenticatedUser;
      return true;
    }
  }

  @Injectable()
  class TenantInterceptor implements NestInterceptor {
    // A platform admin's read runs in the organization they opened.
    intercept(
      context: ExecutionContext,
      next: CallHandler,
    ): Observable<unknown> {
      const { headers } = context.switchToHttp().getRequest();
      const opened = headers['x-open-organization'];
      return new Observable((subscriber) =>
        runWithTenantContext({ organizationId: opened ?? org }, () =>
          opened
            ? runWithTenantReadScope(
                {
                  brandId: otherBrand,
                  isOrganizationOverride: true,
                  organizationId: opened,
                },
                () => next.handle().subscribe(subscriber),
              )
            : next.handle().subscribe(subscriber),
        ),
      );
    }
  }

  const call = (
    actor: string,
    method: 'delete' | 'get' | 'post',
    path: string,
  ) => request(app.getHttpServer())[method](path).set('x-actor', actor);

  const createImage = async (
    brandId: string = brandB,
    organizationId: string = org,
    personaId?: string,
  ) => {
    const { id } = await raw.ingredient.create({
      data: {
        brandId,
        category: IngredientCategory.IMAGE,
        organizationId,
        personaId,
        status: IngredientStatus.GENERATED,
        userId: member,
      },
    });
    return id;
  };

  const createCharacter = async ({
    brandId = brandB,
    organizationId = org,
    pictureCount = 1,
    ...fields
  }: {
    availabilityMode?: PersonaAvailabilityMode;
    availableBrandIds?: string[];
    brandId?: string;
    handle: string;
    isAutopilotEnabled?: boolean;
    label?: string;
    organizationId?: string;
    pictureCount?: number;
    userId?: string;
    voiceExternalId?: string;
  }) => {
    const pictures: string[] = [];
    for (let index = 0; index < pictureCount; index += 1) {
      pictures.push(await createImage(brandId, organizationId));
    }
    const { id } = await raw.persona.create({
      data: {
        label: fields.handle,
        userId: member,
        ...fields,
        avatarIngredientId: pictures[0],
        brandId,
        organizationId,
        references: {
          create: pictures.map((ingredientId, position) => ({
            ingredientId,
            position,
          })),
        },
      },
    });
    return { id, pictures };
  };

  const resolveHandle = (handle: string, brandId = brandB) =>
    runWithTenantContext({ organizationId: org }, () =>
      personas.resolveCharacterHandles({
        brandId,
        handles: [handle],
        organizationId: org,
      }),
    );
  const isLive = async (id: string) =>
    !(await raw.persona.findUniqueOrThrow({ where: { id } })).isDeleted;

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
      data: [owner, member, colleague].map((id) => ({ handle: id, id })),
    });
    for (const id of [org, otherOrg]) {
      await raw.organization.create({
        data: { id, label: id, slug: id, userId: owner },
      });
    }
    await raw.brand.createMany({
      data: [
        { id: brandA, label: 'Brand A', organizationId: org },
        { id: brandB, label: 'Brand B', organizationId: org },
        { id: otherBrand, label: 'Other', organizationId: otherOrg },
      ].map((brand) => ({ ...brand, slug: brand.id, userId: owner })),
    });
    for (const [userId, key, brandIds] of [
      [owner, MemberRole.OWNER, []],
      [member, MemberRole.CREATOR, [brandB]],
      [colleague, MemberRole.CREATOR, [brandB]],
    ] as const) {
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

    const logger = createMockLogger();
    const module = await Test.createTestingModule({
      controllers: [CharacterLifecycleController, PersonasController],
      providers: [
        BrandAccessService,
        CharacterLifecycleService,
        CharacterOwnershipService,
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
        { provide: APP_INTERCEPTOR, useClass: TenantInterceptor },
        { provide: APP_INTERCEPTOR, useClass: BrandLimitInterceptor },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.init();
    personas = module.get(PersonasService);
  });

  beforeEach(() => {
    // The unit setup unstubs env after every test; access is Cloud only.
    vi.stubEnv('GENFEED_CLOUD', '1');
  });

  afterEach(async () => {
    const where = { organizationId: { in: [org, otherOrg] } };
    await raw.personaGrant.deleteMany({
      where: { ownerOrganizationId: org },
    });
    await raw.personaAvailabilityAudit.deleteMany({ where });
    await raw.personaReference.deleteMany({ where });
    await raw.post.deleteMany({ where });
    await raw.tag.deleteMany({ where });
    await raw.ingredient.updateMany({ data: { personaId: null }, where });
    await raw.persona.deleteMany({ where });
    await raw.credential.deleteMany({ where });
    await raw.ingredient.deleteMany({ where });
  });

  afterAll(async () => {
    const organizations = { in: [org, otherOrg] };
    await app?.close();
    await raw.member.deleteMany({ where: { organizationId: organizations } });
    await raw.brand.deleteMany({ where: { organizationId: organizations } });
    await raw.organization.deleteMany({ where: { id: organizations } });
    await raw.user.deleteMany({
      where: { id: { in: [owner, member, colleague] } },
    });
    await db?.$disconnect();
    await raw.$disconnect();
  });

  it('moves pictures in order and everything made with the duplicate', async () => {
    const kept = await createCharacter({ handle: 'anna', pictureCount: 2 });
    const duplicate = await createCharacter({
      handle: 'anna-2',
      isAutopilotEnabled: true,
      pictureCount: 2,
      voiceExternalId: 'voice-1',
    });
    const media = await createImage(brandB, org, duplicate.id);
    const trashed = await createImage(brandB, org, duplicate.id);
    await raw.ingredient.update({
      data: { isDeleted: true },
      where: { id: trashed },
    });
    const post = await raw.post.create({
      data: {
        brandId: brandB,
        description: 'Hello',
        label: 'Hello',
        organizationId: org,
        personaId: duplicate.id,
        status: PostStatus.SCHEDULED,
        userId: member,
      },
    });
    const merged = [...kept.pictures, ...duplicate.pictures];

    const preview = await call(
      member,
      'get',
      `/personas/${kept.id}/merge?duplicateId=${duplicate.id}`,
    ).expect(200);
    expect(preview.body.data).toMatchObject({
      addedBrandNames: [],
      isAutopilotStopping: true,
      isVoiceMoving: true,
      leftOutIngredientIds: [],
      referenceIngredientIds: merged,
      usage: { mediaCount: 1, postCount: 1, scheduledPostCount: 1 },
    });
    await expect(isLive(duplicate.id)).resolves.toBe(true);

    const response = await call(member, 'post', `/personas/${kept.id}/merge`)
      .send({ duplicateId: duplicate.id })
      .expect(200);

    expect(
      response.body.data.map(
        (row: { ingredientId: string }) => row.ingredientId,
      ),
    ).toEqual(merged);
    await expect(
      raw.persona.findUniqueOrThrow({ where: { id: kept.id } }),
    ).resolves.toMatchObject({
      avatarIngredientId: kept.pictures[0],
      handle: 'anna',
      label: 'anna',
      voiceExternalId: 'voice-1',
    });
    await expect(isLive(duplicate.id)).resolves.toBe(false);
    for (const id of [media, trashed]) {
      await expect(
        raw.ingredient.findUniqueOrThrow({ where: { id } }),
      ).resolves.toMatchObject({ personaId: kept.id });
    }
    await expect(
      raw.post.findUniqueOrThrow({ where: { id: post.id } }),
    ).resolves.toMatchObject({ personaId: kept.id });
  });

  it('finds the person by the handles and ids of every merged duplicate', async () => {
    const first = await createCharacter({ handle: 'anna-3' });
    const second = await createCharacter({ handle: 'anna-2' });
    const kept = await createCharacter({ handle: 'anna' });
    for (const [keptId, duplicateId] of [
      [second.id, first.id],
      [kept.id, second.id],
    ]) {
      await call(member, 'post', `/personas/${keptId}/merge`)
        .send({ duplicateId })
        .expect(200);
    }
    const pictures = [...kept.pictures, ...second.pictures, ...first.pictures];

    for (const handle of ['anna', 'anna-2', 'anna-3']) {
      await expect(resolveHandle(handle)).resolves.toMatchObject({
        resolvedIngredientIds: pictures,
        unresolvedHandles: [],
      });
    }
    // A brand that never had these characters gains none of their handles.
    await expect(resolveHandle('anna-2', brandA)).resolves.toMatchObject({
      unresolvedHandles: ['anna-2'],
    });
    await expect(
      runWithTenantContext({ organizationId: org }, () =>
        personas.findAvailableToBrand({
          brandId: brandB,
          organizationId: org,
          personaId: first.id,
        }),
      ),
    ).resolves.toMatchObject({ id: kept.id });
    const mentions = await call(member, 'get', '/personas/mentions').expect(
      200,
    );
    expect(mentions.body.mentions).toEqual([
      expect.objectContaining({
        id: kept.id,
        mergedFrom: expect.arrayContaining([
          { handle: 'anna-2', id: second.id },
          { handle: 'anna-3', id: first.id },
        ]),
      }),
    ]);

    // Somebody new with the old handle is found instead.
    const fresh = await createCharacter({ handle: 'anna-2' });
    await expect(resolveHandle('anna-2')).resolves.toMatchObject({
      resolvedIngredientIds: fresh.pictures,
    });
  });

  it('leads every earlier merge to the kept character, however many there are', async () => {
    const duplicate = await createCharacter({ handle: 'anna-2' });
    const kept = await createCharacter({ handle: 'anna' });
    const earlierMergeCount = 201;
    await raw.persona.createMany({
      data: Array.from({ length: earlierMergeCount }, (_, index) => ({
        brandId: brandB,
        config: { mergedInto: duplicate.id },
        handle: `anna-old-${index}`,
        isDeleted: true,
        label: 'Anna',
        organizationId: org,
        userId: member,
      })),
    });

    await call(member, 'post', `/personas/${kept.id}/merge`)
      .send({ duplicateId: duplicate.id })
      .expect(200);

    const countLeadingTo = (id: string) =>
      raw.persona.count({
        where: {
          config: { equals: id, path: ['mergedInto'] },
          organizationId: org,
        },
      });
    await expect(countLeadingTo(duplicate.id)).resolves.toBe(0);
    await expect(countLeadingTo(kept.id)).resolves.toBe(earlierMergeCount + 1);
  });

  it('keeps the first pictures up to the cap and names the rest', async () => {
    const kept = await createCharacter({
      handle: 'anna',
      pictureCount: MAX_CHARACTER_REFERENCES - 1,
    });
    const duplicate = await createCharacter({
      handle: 'anna-2',
      pictureCount: 2,
    });

    const preview = await call(
      member,
      'get',
      `/personas/${kept.id}/merge?duplicateId=${duplicate.id}`,
    ).expect(200);
    expect(preview.body.data.leftOutIngredientIds).toEqual([
      duplicate.pictures[1],
    ]);

    const response = await call(member, 'post', `/personas/${kept.id}/merge`)
      .send({ duplicateId: duplicate.id })
      .expect(200);
    expect(response.body.data).toHaveLength(MAX_CHARACTER_REFERENCES);
    await expect(
      raw.ingredient.findUniqueOrThrow({
        where: { id: duplicate.pictures[1] },
      }),
    ).resolves.toMatchObject({ isDeleted: false });
  });

  it('opens the kept character to the brands of the duplicate, for an owner only', async () => {
    const kept = await createCharacter({ handle: 'anna', userId: owner });
    const duplicate = await createCharacter({
      brandId: brandA,
      handle: 'anna-2',
      userId: owner,
    });

    await call(member, 'post', `/personas/${kept.id}/merge`)
      .send({ duplicateId: duplicate.id })
      .expect(404);

    const preview = await call(
      owner,
      'get',
      `/personas/${kept.id}/merge?duplicateId=${duplicate.id}`,
    ).expect(200);
    expect(preview.body.data.addedBrandNames).toEqual(['Brand A']);
    await call(owner, 'post', `/personas/${kept.id}/merge`)
      .send({ duplicateId: duplicate.id })
      .expect(200);

    const after = await raw.persona.findUniqueOrThrow({
      where: { id: kept.id },
    });
    expect(after.availabilityMode).toBe(SELECTED_BRANDS);
    expect([...after.availableBrandIds].sort()).toEqual(
      [brandA, brandB].sort(),
    );
    await expect(resolveHandle('anna-2', brandA)).resolves.toMatchObject({
      unresolvedHandles: [],
    });
  });

  it('does not hand an old merge pointer to the kept character', async () => {
    const stranger = await createCharacter({ handle: 'bob' });
    const kept = await createCharacter({ handle: 'anna' });
    const duplicate = await createCharacter({ handle: 'anna-2' });
    // Merged into somebody else once, then restored.
    await raw.persona.update({
      data: { config: { mergedInto: stranger.id, tone: 'warm' } },
      where: { id: duplicate.id },
    });

    await call(member, 'post', `/personas/${kept.id}/merge`)
      .send({ duplicateId: duplicate.id })
      .expect(200);

    const after = await raw.persona.findUniqueOrThrow({
      where: { id: kept.id },
    });
    expect(after.config).toEqual({ tone: 'warm' });
  });

  it.each([
    'media',
    'media in the trash',
    'a post',
    'a tag',
    'an earlier merge',
  ])(
    'leaves a merge to an owner when a brand the member cannot open has %s',
    async (use) => {
      const kept = await createCharacter({ handle: 'anna' });
      const duplicate = await createCharacter({ handle: 'anna-2' });
      const own = await createImage(brandB, org, duplicate.id);
      const elsewhere = {
        brandId: brandA,
        label: 'Elsewhere',
        organizationId: org,
        userId: owner,
      };
      if (use.startsWith('media')) {
        const id = await createImage(brandA, org, duplicate.id);
        await raw.ingredient.update({
          data: { isDeleted: use !== 'media' },
          where: { id },
        });
      } else if (use === 'a post') {
        await raw.post.create({
          data: {
            ...elsewhere,
            description: 'Elsewhere',
            personaId: duplicate.id,
            status: PostStatus.SCHEDULED,
          },
        });
      } else if (use === 'a tag') {
        await raw.tag.create({
          data: { ...elsewhere, personas: { connect: { id: duplicate.id } } },
        });
      } else {
        await raw.persona.create({
          data: {
            ...elsewhere,
            config: { mergedInto: duplicate.id },
            handle: 'anna-3',
            isDeleted: true,
          },
        });
      }
      const readUsage = async (actor: string) =>
        (
          await call(actor, 'get', `/personas/${duplicate.id}/usage`).expect(
            200,
          )
        ).body.data;
      const merge = (actor: string) =>
        call(actor, 'post', `/personas/${kept.id}/merge`).send({
          duplicateId: duplicate.id,
        });

      // The member learns that there is more, and none of what it is.
      await expect(readUsage(member)).resolves.toMatchObject({
        isUsedInOtherBrands: true,
        mediaCount: 1,
        postCount: 0,
        scheduledPostCount: 0,
      });
      const preview = await call(
        member,
        'get',
        `/personas/${kept.id}/merge?duplicateId=${duplicate.id}`,
      ).expect(200);
      expect(preview.body.data.usage).toMatchObject({
        isUsedInOtherBrands: true,
        mediaCount: 1,
      });
      await merge(member).expect(403);
      await expect(isLive(duplicate.id)).resolves.toBe(true);
      await expect(
        raw.ingredient.findUniqueOrThrow({ where: { id: own } }),
      ).resolves.toMatchObject({ personaId: duplicate.id });

      // The owner may edit it as the person who made it, and sees everything.
      await raw.persona.updateMany({
        data: { userId: owner },
        where: { id: { in: [kept.id, duplicate.id] } },
      });
      await expect(readUsage(owner)).resolves.toMatchObject({
        isUsedInOtherBrands: false,
        mediaCount: use === 'media' ? 2 : 1,
        postCount: use === 'a post' ? 1 : 0,
      });
      await merge(owner).expect(200);
      await expect(
        raw.ingredient.count({ where: { personaId: duplicate.id } }),
      ).resolves.toBe(0);
      await expect(
        raw.post.count({ where: { personaId: duplicate.id } }),
      ).resolves.toBe(0);
    },
  );

  it('leaves a character open to all brands to somebody who can open them', async () => {
    const kept = await createCharacter({ handle: 'anna', userId: owner });
    const duplicate = await createCharacter({
      availabilityMode: ALL_BRANDS,
      handle: 'anna-2',
      userId: owner,
    });
    const usage = (id: string) =>
      call(owner, 'get', `/personas/${id}/usage`).set('x-key-brand', brandB);

    const shared = await usage(duplicate.id).expect(200);
    expect(shared.body.data.isUsedInOtherBrands).toBe(true);
    const own = await usage(kept.id).expect(200);
    expect(own.body.data.isUsedInOtherBrands).toBe(false);
    for (const [keptId, duplicateId] of [
      [kept.id, duplicate.id],
      [duplicate.id, kept.id],
    ]) {
      await call(owner, 'post', `/personas/${keptId}/merge`)
        .set('x-key-brand', brandB)
        .send({ duplicateId })
        .expect(403);
      await expect(isLive(duplicateId)).resolves.toBe(true);
    }

    await call(owner, 'post', `/personas/${kept.id}/merge`)
      .send({ duplicateId: duplicate.id })
      .expect(200);
  });

  it('keeps old handles and ids of a shared duplicate working where it was used', async () => {
    const duplicate = await createCharacter({
      availabilityMode: SELECTED_BRANDS,
      availableBrandIds: [brandB],
      brandId: brandA,
      handle: 'anna-2',
      userId: owner,
    });
    const ownDuplicate = await createCharacter({ handle: 'anna-3' });
    const kept = await createCharacter({ handle: 'anna', userId: owner });
    for (const { id } of [duplicate, ownDuplicate]) {
      await raw.persona.update({ data: { userId: owner }, where: { id } });
      await call(owner, 'post', `/personas/${kept.id}/merge`)
        .send({ duplicateId: id })
        .expect(200);
    }
    // Never usable in brand B, so its id means nothing there.
    const elsewhere = await createCharacter({
      brandId: brandA,
      handle: 'anna-4',
      userId: owner,
    });
    await call(owner, 'post', `/personas/${kept.id}/merge`)
      .send({ duplicateId: elsewhere.id })
      .expect(200);
    const asMember = <T>(work: () => Promise<T>) =>
      runWithTenantContext({ organizationId: org }, () =>
        runWithBrandLimit([brandB], work, org),
      );

    const resolved = await asMember(() =>
      personas.resolveCharacterHandles({
        brandId: brandB,
        handles: ['anna-2', 'anna'],
        organizationId: org,
      }),
    );
    // Two names of one person are one character.
    expect(resolved.characters).toHaveLength(1);
    expect(resolved.unresolvedHandles).toEqual([]);
    await expect(
      asMember(() =>
        personas.findAvailableToBrand({
          brandId: brandB,
          organizationId: org,
          personaId: duplicate.id,
        }),
      ),
    ).resolves.toMatchObject({ id: kept.id });
    await expect(
      asMember(() =>
        personas.findAvailableToBrand({
          brandId: brandB,
          organizationId: org,
          personaId: elsewhere.id,
        }),
      ),
    ).resolves.toBeNull();
    const mentions = await call(member, 'get', '/personas/mentions').expect(
      200,
    );
    expect(mentions.body.mentions[0].mergedFrom).toEqual(
      expect.arrayContaining([
        { handle: 'anna-2', id: duplicate.id },
        { handle: 'anna-3', id: ownDuplicate.id },
      ]),
    );

    // Brand A never had the other one, so its list does not offer that name.
    const [inBrandA] = await runWithTenantContext({ organizationId: org }, () =>
      personas.listCharacterMentions({ brandId: brandA, organizationId: org }),
    );
    expect(inBrandA.mergedFrom).toEqual([
      { handle: 'anna-2', id: duplicate.id },
      { handle: 'anna-4', id: elsewhere.id },
    ]);
  });

  it('counts only accounts that are still connected', async () => {
    const { id } = await createCharacter({ handle: 'anna' });
    for (const isDeleted of [false, true]) {
      await raw.credential.create({
        data: {
          brandId: brandB,
          isDeleted,
          organizationId: org,
          personas: { connect: { id } },
          platform: 'TWITTER',
          userId: member,
        },
      });
    }

    const usage = await call(member, 'get', `/personas/${id}/usage`).expect(
      200,
    );
    expect(usage.body.data.connectedAccountCount).toBe(1);
  });

  it('leaves an old single picture in the trash out of the plan, as the merge does', async () => {
    const kept = await createCharacter({ handle: 'anna' });
    await raw.personaReference.deleteMany({ where: { personaId: kept.id } });
    await raw.ingredient.update({
      data: { isDeleted: true },
      where: { id: kept.pictures[0] },
    });
    const duplicate = await createCharacter({
      handle: 'anna-2',
      pictureCount: MAX_CHARACTER_REFERENCES,
    });

    const preview = await call(
      member,
      'get',
      `/personas/${kept.id}/merge?duplicateId=${duplicate.id}`,
    ).expect(200);
    expect(preview.body.data).toMatchObject({
      leftOutIngredientIds: [],
      referenceIngredientIds: duplicate.pictures,
    });
    const merged = await call(member, 'post', `/personas/${kept.id}/merge`)
      .send({ duplicateId: duplicate.id })
      .expect(200);
    expect(
      merged.body.data.map((row: { ingredientId: string }) => row.ingredientId),
    ).toEqual(duplicate.pictures);
  });

  it('merges and deletes nothing the caller may not edit', async () => {
    const mine = await createCharacter({ handle: 'anna' });
    const colleagues = await createCharacter({
      handle: 'anna-2',
      userId: colleague,
    });
    const hidden = await createCharacter({ brandId: brandA, handle: 'anna-3' });
    const shared = await createCharacter({
      availabilityMode: ALL_BRANDS,
      brandId: brandA,
      handle: 'anna-4',
    });
    const foreign = await createCharacter({
      brandId: otherBrand,
      handle: 'anna-5',
      organizationId: otherOrg,
    });

    for (const { id } of [colleagues, hidden, shared, foreign]) {
      const responses = [
        await call(member, 'post', `/personas/${mine.id}/merge`).send({
          duplicateId: id,
        }),
        await call(member, 'post', `/personas/${id}/merge`).send({
          duplicateId: mine.id,
        }),
        await call(
          member,
          'get',
          `/personas/${mine.id}/merge?duplicateId=${id}`,
        ),
        await call(member, 'get', `/personas/${id}/usage`),
        await call(member, 'delete', `/personas/${id}`),
        await call(member, 'delete', `/personas/${id}?brandId=${brandB}`),
      ];
      for (const response of responses) {
        expect(
          [403, 404],
          `${response.request.method} ${response.request.url}`,
        ).toContain(response.status);
      }
      await expect(isLive(id)).resolves.toBe(true);
    }
    // Naming the brand the caller has no access to opens nothing either.
    const named = await call(
      member,
      'delete',
      `/personas/${hidden.id}?brandId=${brandA}`,
    );
    expect([403, 404]).toContain(named.status);
    await expect(isLive(hidden.id)).resolves.toBe(true);
    // An owner of this organization reaches no character of another one.
    await call(owner, 'post', `/personas/${mine.id}/merge`)
      .send({ duplicateId: foreign.id })
      .expect(404);
    for (const [handle, brandId] of [
      ['bob', brandA],
      ['bob-2', otherBrand],
    ]) {
      const other = await createCharacter({ handle });
      const response = await call(
        member,
        'post',
        `/personas/${mine.id}/merge`,
      ).send({ brandId, duplicateId: other.id });
      expect([403, 404]).toContain(response.status);
      await expect(isLive(other.id)).resolves.toBe(true);
    }
    await call(member, 'post', `/personas/${mine.id}/merge`)
      .send({ duplicateId: mine.id })
      .expect(422);
  });

  it('does not merge away a character another organization was given', async () => {
    const kept = await createCharacter({ handle: 'anna', userId: owner });
    const duplicate = await createCharacter({
      handle: 'anna-2',
      userId: owner,
    });
    await raw.personaGrant.create({
      data: {
        grantedByUserId: owner,
        ownerOrganizationId: org,
        personaId: duplicate.id,
        recipientOrganizationId: otherOrg,
      },
    });

    const usage = await call(
      owner,
      'get',
      `/personas/${duplicate.id}/usage`,
    ).expect(200);
    expect(usage.body.data.grantedOrganizationNames).toEqual([otherOrg]);
    await call(owner, 'post', `/personas/${kept.id}/merge`)
      .send({ duplicateId: duplicate.id })
      .expect(422);
    await expect(isLive(duplicate.id)).resolves.toBe(true);
    // The other way round it may, after saying who will see the pictures.
    const preview = await call(
      owner,
      'get',
      `/personas/${duplicate.id}/merge?duplicateId=${kept.id}`,
    ).expect(200);
    expect(preview.body.data.organizationNamesGainingPictures).toEqual([
      otherOrg,
    ]);
    await call(owner, 'post', `/personas/${duplicate.id}/merge`)
      .send({ duplicateId: kept.id })
      .expect(200);
  });

  it('reads the organization a platform admin opened, not their own', async () => {
    const fields = { brandId: otherBrand, organizationId: otherOrg };
    const kept = await createCharacter({ ...fields, handle: 'anna' });
    const duplicate = await createCharacter({ ...fields, handle: 'anna-2' });

    const usage = await call(owner, 'get', `/personas/${kept.id}/usage`)
      .set('x-open-organization', otherOrg)
      .expect(200);
    expect(usage.body.data.pictureCount).toBe(1);

    const preview = await call(
      owner,
      'get',
      `/personas/${kept.id}/merge?duplicateId=${duplicate.id}`,
    )
      .set('x-open-organization', otherOrg)
      .expect(200);
    expect(preview.body.data.referenceIngredientIds).toEqual([
      ...kept.pictures,
      ...duplicate.pictures,
    ]);
  });

  it('deletes a character and leaves its pictures in the Library', async () => {
    const { id, pictures } = await createCharacter({
      handle: 'anna',
      pictureCount: 2,
    });

    await call(member, 'delete', `/personas/${id}?brandId=${brandB}`).expect(
      200,
    );

    await expect(isLive(id)).resolves.toBe(false);
    await expect(
      raw.ingredient.count({
        where: { id: { in: pictures }, isDeleted: false },
      }),
    ).resolves.toBe(2);
    await expect(resolveHandle('anna')).resolves.toMatchObject({
      unresolvedHandles: ['anna'],
    });
  });
});
