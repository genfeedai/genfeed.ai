import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { findRecordOutsideBrands } from '@api/collections/api-keys/utils/find-record-outside-brands.util';
import { IngredientBrandMoveService } from '@api/collections/ingredients/services/ingredient-brand-move.service';
import { IngredientTagsService } from '@api/collections/ingredients/services/ingredient-tags.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { LibraryAutoSortService } from '@api/collections/library-auto-sort/services/library-auto-sort.service';
import { LibraryElementsService } from '@api/collections/library-elements/services/library-elements.service';
import { PersonaGrantReadService } from '@api/collections/personas/services/persona-grant-read.service';
import { PersonasService } from '@api/collections/personas/services/personas.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import type { SystemWorkflowActionExecutor } from '@api/collections/workflows/system-workflow-runner.service';
import { resolveWorkflowMediaReference } from '@api/collections/workflows/utils/workflow-media-plan-values.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { AssignedBrandsGuard } from '@api/helpers/guards/assigned-brands/assigned-brands.guard';
import { BrandLimitInterceptor } from '@api/helpers/interceptors/brand-limit/brand-limit.interceptor';
import { assertRequestWithinKeyBrands } from '@api/helpers/utils/auth/assert-within-key-brands.util';
import { ContentOrchestrationService } from '@api/services/content-orchestration/content-orchestration.service';
import { PersonaContentPlanService } from '@api/services/persona-content/persona-content-plan.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  CredentialPlatform,
  ImageTaskModel,
  IngredientCategory,
  IngredientStatus,
  MemberRole,
  PersonaAvailabilityMode,
  TagBulkAction,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import {
  crossOrgUnsafe,
  runWithTenantContext,
} from '@libs/prisma/tenant-context';
import {
  All,
  type CanActivate,
  Controller,
  type ExecutionContext,
  type HttpException,
  type INestApplication,
  Injectable,
} from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import request from 'supertest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

const { ALL_BRANDS, OWNING_BRAND, SELECTED_BRANDS } = PersonaAvailabilityMode;

/** What the route of the next request does. */
const route: { work: () => Promise<unknown> } = { work: async () => null };

@Controller('work')
@AssignedBrandsOnly('content')
class WorkController {
  @All(':id')
  async byId() {
    return { result: await route.work() };
  }

  @All()
  async run() {
    return { result: await route.work() };
  }
}

/**
 * Characters and Library elements shared between brands, for a member and an
 * API key that work in brand B only. The guards, brand limit, services and
 * tenant-guarded client are the real ones; authentication is a stand-in.
 */
describe.skipIf(!connectionString)('characters shared with a brand', () => {
  const raw = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const [org, partner, stranger] = [randomUUID(), randomUUID(), randomUUID()];
  const [brandA, brandB, brandC, partnerBrand] = Array.from({ length: 4 }, () =>
    randomUUID(),
  );
  const [owner, member, limitedKey, widerKey] = Array.from({ length: 4 }, () =>
    randomUUID(),
  );
  /** Ids by the name each fixture is created with. */
  const persona: Record<string, string> = {};
  const element: Record<string, string> = {};
  const image: Record<string, string> = {};

  const session = (userId: string): AuthenticatedUser =>
    ({
      brandId: brandB,
      id: userId,
      organizationId: org,
      userId,
    }) as AuthenticatedUser;
  const actors = {
    key: {
      ...session(owner),
      allowedBrandIds: [brandB],
      apiKeyId: limitedKey,
      isApiKey: true,
      scopes: [],
      sharedCharactersIn: org,
    } as AuthenticatedUser,
    member: session(member),
    owner: session(owner),
    /** Names a brand its member does not have. */
    widerKey: {
      ...session(member),
      allowedBrandIds: [brandB, brandC],
      apiKeyId: widerKey,
      isApiKey: true,
      scopes: [],
      sharedCharactersIn: org,
    } as AuthenticatedUser,
  };
  type Actor = keyof typeof actors;

  let db: PrismaService;
  let app: INestApplication;
  let personas: PersonasService;
  let elements: LibraryElementsService;

  /** Signs the caller in and holds a limited key the way its own guard does. */
  @Injectable()
  class HeaderAuthGuard implements CanActivate {
    async canActivate(context: ExecutionContext): Promise<boolean> {
      const req = context.switchToHttp().getRequest();
      const user = actors[req.headers['x-actor'] as Actor];
      req.user = user;
      const allowed = user.allowedBrandIds;
      if (allowed) {
        await assertRequestWithinKeyBrands(
          req,
          { brandIds: allowed, sharedCharactersIn: org },
          (ids, usable) =>
            findRecordOutsideBrands(db, org, allowed, ids, usable),
        );
      }
      return true;
    }
  }

  /** Runs `work` as the route of a request that names `references`. */
  const as = async <T>(
    actor: Actor,
    work: () => Promise<T>,
    references: string[] = [],
  ) => {
    let failure: unknown;
    route.work = async () =>
      await runWithTenantContext({ organizationId: org }, async () => {
        try {
          return await work();
        } catch (error: unknown) {
          failure = error;
          throw error;
        }
      });
    const response = await request(app.getHttpServer())
      .post('/work')
      .set('x-actor', actor)
      .send({ references });
    return {
      failure,
      result: response.body.result as T,
      status: response.status,
    };
  };

  const admit = (ingredientIds: string[]) =>
    personas.resolveCharacterReferences({
      brandId: brandB,
      ingredientIds,
      organizationId: org,
      path: 'image',
    });
  const readImages = (ids: string[]) =>
    db.ingredient.findMany({
      select: { id: true },
      where: { id: { in: ids }, isDeleted: false, organizationId: org },
    });
  /** What generation does with a picture: check it, read it, link the result. */
  const generate = (id: string) => async () => {
    const { personaId } = await admit([id]);
    const [source] = await readImages([id]);
    if (!source) return { sources: [] as string[] };
    const output = await db.ingredient.create({
      data: {
        brandId: brandB,
        category: IngredientCategory.IMAGE,
        organizationId: org,
        personaId,
        sources: { connect: [{ id: source.id }] },
        userId: member,
      },
      select: { personaId: true, sources: { select: { id: true } } },
    });
    return {
      personaId: output.personaId,
      sources: output.sources.map((row) => row.id),
    };
  };
  const mentions = async () =>
    (
      await personas.listCharacterMentions({
        brandId: brandB,
        organizationId: org,
      })
    )
      .map((item) => `${item.handle}:${item.referenceIngredientIds.length}`)
      .sort();
  const elementHandles = async () =>
    (
      await elements.list(
        { brandId: brandB, organizationId: org },
        {
          kind: ['LOCATION'],
          limit: 50,
          page: 1,
        },
      )
    ).docs
      .map((row) => `${row.handle}:${row.referenceIngredientIds.length}`)
      .sort();

  /** One step of a saved content plan, with the provider and storage faked. */
  const runPlanStep = async (assetId: string) => {
    let step: SystemWorkflowActionExecutor | undefined;
    const orchestration: ContentOrchestrationService = Object.assign(
      Object.create(ContentOrchestrationService.prototype),
      {
        filesClientService: { uploadToS3: async () => ({}) },
        ingredientsService: { patch: async () => undefined },
        metadataService: { patch: async () => undefined },
        personasService: personas,
        sharedService: {
          createMediaDocumentsInternal: async ({
            brandId,
            organizationId,
            personaId,
            userId,
          }: Record<string, string>) => ({
            ingredientData: await db.ingredient.create({
              data: {
                brandId,
                category: IngredientCategory.IMAGE,
                organizationId,
                personaId,
                userId,
              },
            }),
            metadataData: { id: 'metadata' },
          }),
        },
        stepExecutorService: {
          execute: async () => ({
            contentType: 'image',
            url: 'https://provider.test/result.png',
          }),
        },
        systemWorkflowRunner: {
          registerAction: (
            actionId: string,
            executor: SystemWorkflowActionExecutor,
          ) => {
            if (actionId === 'content.pipeline.generate-image') step = executor;
          },
        },
      },
    );
    orchestration.onModuleInit();
    return step?.({
      context: {
        organizationId: org,
        runId: 'run',
        userId: member,
        workflowId: 'workflow',
        workflowVersionId: 'version',
      },
      input: {
        brandId: brandB,
        pipelineContext: { runReferences: [{ assetId }] },
        publishMode: 'none',
        step: { model: ImageTaskModel.FAL, type: 'text-to-image' },
        stepIndex: 0,
      },
      provenance: {
        executionId: 'run',
        workflowId: 'workflow',
        workflowLabel: 'Plan',
      },
    });
  };

  /** Everything a refusal tells the caller. */
  const refusal = (failure: unknown) =>
    JSON.stringify((failure as HttpException).getResponse());

  const createImage = async (
    name: string,
    brandId: string,
    organizationId: string = org,
  ) => {
    image[name] = randomUUID();
    await raw.ingredient.create({
      data: {
        brandId,
        category: IngredientCategory.IMAGE,
        id: image[name],
        organizationId,
        status: IngredientStatus.GENERATED,
        userId: owner,
      },
    });
    return image[name];
  };
  const createCharacter = async (
    handle: string,
    data: {
      availabilityMode?: PersonaAvailabilityMode;
      availableBrandIds?: string[];
      brandId?: string;
      imageBrandId?: string;
      isDeleted?: boolean;
      organizationId?: string;
    } = {},
  ) => {
    const { imageBrandId, ...fields } = data;
    const organizationId = data.organizationId ?? org;
    const brandId = data.brandId ?? brandA;
    const ingredientId = await createImage(
      handle,
      imageBrandId ?? brandId,
      organizationId,
    );
    persona[handle] = randomUUID();
    await raw.persona.create({
      data: {
        ...fields,
        avatarIngredientId: ingredientId,
        brandId,
        handle,
        id: persona[handle],
        label: `Character ${handle}`,
        organizationId,
        userId: owner,
      },
    });
    await raw.personaReference.create({
      data: {
        ingredientId,
        organizationId,
        personaId: persona[handle],
        position: 0,
      },
    });
  };
  const createElement = async (
    handle: string,
    data: {
      availabilityMode?: PersonaAvailabilityMode;
      availableBrandIds?: string[];
      brandId?: string;
      isDeleted?: boolean;
    } = {},
  ) => {
    const brandId = data.brandId ?? brandA;
    const ingredientId = await createImage(handle, brandId);
    element[handle] = randomUUID();
    await raw.libraryElement.create({
      data: {
        ...data,
        brandId,
        handle,
        id: element[handle],
        label: `Element ${handle}`,
        organizationId: org,
        type: 'LOCATION',
        userId: owner,
      },
    });
    await raw.libraryElementReference.create({
      data: {
        elementId: element[handle],
        ingredientId,
        organizationId: org,
        position: 0,
      },
    });
  };
  const createGrant = async (
    handle: string,
    data: {
      availabilityMode?: PersonaAvailabilityMode;
      availableBrandIds?: string[];
      recipientOrganizationId?: string;
      revokedAt?: Date;
    } = {},
    isDeleted = false,
  ) => {
    await createCharacter(handle, {
      brandId: partnerBrand,
      isDeleted,
      organizationId: partner,
    });
    await raw.personaGrant.create({
      data: {
        grantedByUserId: owner,
        ownerOrganizationId: partner,
        personaId: persona[handle],
        recipientOrganizationId: org,
        ...data,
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
    await raw.organization.createMany({
      data: [org, partner, stranger].map((id) => ({
        id,
        label: id,
        slug: id,
        userId: owner,
      })),
    });
    await raw.brand.createMany({
      data: [
        [brandA, org, 'Secret brand'],
        [brandB, org, 'Own brand'],
        [brandC, org, 'Third brand'],
        [partnerBrand, partner, 'Partner brand'],
      ].map(([id, organizationId, label]) => ({
        id,
        label,
        organizationId,
        slug: id,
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
    for (const [id, userId, allowedBrandIds] of [
      [limitedKey, owner, [brandB]],
      [widerKey, member, [brandB, brandC]],
    ] as const) {
      await raw.apiKey.create({
        data: {
          id,
          key: id,
          label: 'Limited',
          metadata: { allowedBrandIds: [...allowedBrandIds] },
          organizationId: org,
          scopes: [],
          userId,
        },
      });
    }

    const reach = {
      deleted: { availabilityMode: ALL_BRANDS, isDeleted: true },
      elsewhere: {
        availabilityMode: SELECTED_BRANDS,
        availableBrandIds: [brandA, brandC],
      },
      everyone: { availabilityMode: ALL_BRANDS },
      own: { brandId: brandB },
      private: { availabilityMode: OWNING_BRAND },
      // A list left over from before the choice was narrowed counts for nothing.
      narrowed: {
        availabilityMode: OWNING_BRAND,
        availableBrandIds: [brandA, brandB],
      },
      selected: {
        availabilityMode: SELECTED_BRANDS,
        availableBrandIds: [brandA, brandB],
      },
    };
    for (const [name, data] of Object.entries(reach)) {
      await createCharacter(name, data);
      await createElement(`el-${name}`, data);
    }
    await createGrant('granted');
    await createGrant('granted-selected', {
      availabilityMode: SELECTED_BRANDS,
      availableBrandIds: [brandB],
    });
    await createGrant('granted-elsewhere', {
      availabilityMode: SELECTED_BRANDS,
      availableBrandIds: [brandC],
    });
    await createGrant('granted-withdrawn', { revokedAt: new Date() });
    await createGrant('granted-stranger', {
      recipientOrganizationId: stranger,
    });
    await createGrant('granted-deleted', {}, true);
    await createImage('plain', brandA);
    await createImage('mine', brandB);
    for (const name of ['everyone', 'private']) {
      await createImage(`made-with-${name}`, brandB);
      await raw.ingredient.update({
        data: { personaId: persona[name] },
        where: { id: image[`made-with-${name}`] },
      });
    }

    const logger = createMockLogger();
    const module = await Test.createTestingModule({
      controllers: [WorkController],
      providers: [
        BrandAccessService,
        { provide: PrismaService, useValue: db },
        { provide: APP_GUARD, useClass: HeaderAuthGuard },
        { provide: APP_GUARD, useClass: AssignedBrandsGuard },
        { provide: APP_INTERCEPTOR, useClass: BrandLimitInterceptor },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
    personas = new PersonasService(db, logger, new PersonaGrantReadService(db));
    elements = new LibraryElementsService(db, personas);
  });

  beforeEach(() => {
    // The unit setup unstubs env after every test; access is Cloud only.
    vi.stubEnv('GENFEED_CLOUD', '1');
  });

  afterAll(async () => {
    await app?.close();
    const organizationId = { in: [org, partner, stranger] };
    await raw.personaGrant.deleteMany({
      where: { ownerOrganizationId: partner },
    });
    await raw.personaReference.deleteMany({ where: { organizationId } });
    await raw.libraryElementReference.deleteMany({ where: { organizationId } });
    await raw.libraryElement.deleteMany({ where: { organizationId } });
    await raw.ingredient.updateMany({
      data: { personaId: null },
      where: { organizationId },
    });
    await raw.post.deleteMany({ where: { organizationId } });
    await raw.persona.deleteMany({ where: { organizationId } });
    await raw.ingredient.deleteMany({ where: { organizationId } });
    await raw.folder.deleteMany({ where: { organizationId } });
    await raw.tag.deleteMany({ where: { organizationId } });
    await raw.apiKey.deleteMany({ where: { organizationId } });
    await raw.member.deleteMany({ where: { organizationId } });
    await raw.brand.deleteMany({ where: { organizationId } });
    await raw.organization.deleteMany({ where: { id: organizationId } });
    await raw.user.deleteMany({ where: { id: { in: [owner, member] } } });
    await db?.$disconnect();
    await raw.$disconnect();
  });

  const SHARED = ['everyone:1', 'own:1', 'selected:1'];
  const GRANTED = ['granted-selected:1', 'granted:1'];

  describe.each(['member', 'key', 'widerKey'] as const)(
    'a %s of brand B',
    (caller) => {
      it('finds characters shared with or granted to the brand, with pictures', async () => {
        const { result } = await as(caller, mentions);

        expect(result).toEqual([...SHARED, ...GRANTED].sort());
      });

      it('finds Library elements shared with the brand, with pictures', async () => {
        const { result } = await as(caller, elementHandles);

        expect(result).toEqual(SHARED.map((handle) => `el-${handle}`));
      });

      it('reads nothing of a character without naming the brand either', async () => {
        const { result } = await as(caller, async () => ({
          elements: (
            await db.libraryElement.findMany({
              where: { isDeleted: false, organizationId: org },
            })
          ).map((row) => row.handle),
          grants: await db.personaGrant.count({
            where: { recipientOrganizationId: org },
          }),
          personas: (
            await db.persona.findMany({
              where: { isDeleted: false, organizationId: org },
            })
          ).map((row) => row.handle),
        }));

        expect(result.personas.sort()).toEqual(['everyone', 'own', 'selected']);
        expect(result.elements.sort()).toEqual([
          'el-everyone',
          'el-own',
          'el-selected',
        ]);
        expect(result.grants).toBe(2);
      });

      it('resolves a shared handle and a granted one', async () => {
        const { result } = await as(caller, () =>
          personas.resolveCharacterHandles({
            brandId: brandB,
            handles: [
              'everyone',
              'granted',
              'private',
              'elsewhere',
              'deleted',
              'granted-withdrawn',
              'granted-elsewhere',
              'granted-stranger',
              'granted-deleted',
            ],
            organizationId: org,
          }),
        );

        expect(result).toEqual({
          resolvedIngredientIds: [image.everyone, image.granted],
          unresolvedHandles: [
            'private',
            'elsewhere',
            'deleted',
            'granted-withdrawn',
            'granted-elsewhere',
            'granted-stranger',
            'granted-deleted',
          ],
        });
      });

      it.each(['everyone', 'selected'])(
        'generates with the picture of the %s character and links the result',
        async (name) => {
          const { result, status } = await as(caller, generate(image[name]), [
            image[name],
          ]);

          expect(status).toBe(200);
          expect(result).toEqual({
            personaId: persona[name],
            sources: [image[name]],
          });
        },
      );

      it.each(['el-everyone', 'el-selected'])(
        'generates with the picture of the %s element',
        async (name) => {
          const { result, status } = await as(caller, generate(image[name]), [
            image[name],
          ]);

          expect(status).toBe(200);
          expect(result.sources).toEqual([image[name]]);
        },
      );

      it('reads the picture of a granted character once it is allowed', async () => {
        const read = () =>
          db.ingredient.findFirst({
            select: { id: true },
            where: {
              id: image.granted,
              isDeleted: false,
              organizationId: partner,
            },
          });
        const { result } = await as(caller, async () => {
          const before = await crossOrgUnsafe(read);
          const { grantedAvatarOwners } = await admit([image.granted]);
          const after = await crossOrgUnsafe(read);
          return {
            after,
            before,
            owner: grantedAvatarOwners.get(image.granted),
          };
        });

        expect(result).toEqual({
          after: { id: image.granted },
          before: null,
          owner: partner,
        });
      });

      it.each([
        'plain',
        'private',
        'narrowed',
        'elsewhere',
        'deleted',
        'el-private',
        'el-narrowed',
        'el-elsewhere',
        'el-deleted',
      ])('gets 404 for the %s file of another brand', async (name) => {
        const { status } = await as(caller, generate(image[name]), [
          image[name],
        ]);
        expect(status).toBe(404);

        // Unnamed in the request, it is still not there.
        const { result } = await as(caller, () => readImages([image[name]]));
        expect(result).toEqual([]);
      });

      it.each([
        'granted-withdrawn',
        'granted-elsewhere',
        'granted-stranger',
        'granted-deleted',
      ])('gets no use of the %s character', async (name) => {
        const { result } = await as(caller, async () => ({
          admitted: await admit([image[name]]).then(
            (admission) => [...admission.availableAvatarIds],
            // Granted, but to another brand: refused as not found.
            (error: unknown) => {
              if (error instanceof NotFoundException) return [];
              throw error;
            },
          ),
          character: await personas.findAvailableToBrand({
            brandId: brandB,
            organizationId: org,
            personaId: persona[name],
          }),
          file: await crossOrgUnsafe(() =>
            db.ingredient.findFirst({
              where: {
                id: image[name],
                isDeleted: false,
                organizationId: partner,
              },
            }),
          ),
        }));

        expect(result).toEqual({ admitted: [], character: null, file: null });
      });

      it('gets 404 for a picture taken off the character or put in the trash', async () => {
        const changing = `changing-${caller}`;
        await createCharacter(changing, { availabilityMode: ALL_BRANDS });
        onTestFinished(async () => {
          await raw.persona.update({
            data: { isDeleted: true },
            where: { id: persona[changing] },
          });
        });
        const id = image[changing];
        expect((await as(caller, generate(id), [id])).status).toBe(200);

        await raw.ingredient.update({
          data: { isDeleted: true },
          where: { id },
        });
        expect((await as(caller, generate(id), [id])).status).toBe(404);

        await raw.ingredient.update({
          data: { isDeleted: false },
          where: { id },
        });
        await createImage('replacement', brandA);
        await raw.personaReference.updateMany({
          data: { ingredientId: image.replacement },
          where: { personaId: persona[changing] },
        });
        await raw.persona.update({
          data: { avatarIngredientId: image.replacement },
          where: { id: persona[changing] },
        });
        expect((await as(caller, generate(id), [id])).status).toBe(404);
      });

      it('sees shared pictures in no list and by no id before the check', async () => {
        const { result } = await as(caller, async () => ({
          byId: await readImages([image.everyone, image['el-everyone']]),
          listed: (
            await db.ingredient.findMany({
              select: { brandId: true },
              where: { isDeleted: false, organizationId: org },
            })
          ).filter((row) => row.brandId !== brandB),
        }));

        expect(result).toEqual({ byId: [], listed: [] });
      });

      it.each(['get', 'patch', 'put', 'delete'] as const)(
        'cannot %s the shared picture itself',
        async (method) => {
          route.work = async () => 'reached';
          for (const id of [image.everyone, image['el-everyone']]) {
            await request(app.getHttpServer())
              [method](`/work/${id}`)
              .set('x-actor', caller)
              .expect(404);
          }
        },
      );

      it('cannot edit, share, delete or change the pictures of a shared character', async () => {
        const own = { id: persona.everyone, organizationId: org };
        const attempts: Array<() => Promise<unknown>> = [
          () => db.persona.update({ data: { label: 'x' }, where: own }),
          () => db.persona.update({ data: { isDeleted: true }, where: own }),
          () =>
            db.persona.update({
              data: { availabilityMode: OWNING_BRAND },
              where: own,
            }),
          () =>
            db.personaReference.create({
              data: {
                ingredientId: image.mine,
                organizationId: org,
                personaId: persona.everyone,
                position: 5,
              },
            }),
          () =>
            db.personaGrant.create({
              data: {
                grantedByUserId: member,
                ownerOrganizationId: org,
                personaId: persona.everyone,
                recipientOrganizationId: partner,
              },
            }),
          () =>
            db.libraryElement.update({
              data: { label: 'x' },
              where: { id: element['el-everyone'], organizationId: org },
            }),
          () =>
            db.libraryElementReference.create({
              data: {
                elementId: element['el-everyone'],
                ingredientId: image.mine,
                organizationId: org,
                position: 5,
              },
            }),
          async () => {
            await admit([image.everyone]);
            return db.ingredient.update({
              data: { isDeleted: true },
              where: { id: image.everyone, organizationId: org },
            });
          },
        ];
        for (const attempt of attempts) {
          const { failure } = await as(caller, attempt);
          expect(failure).toMatchObject({ code: 'P2025' });
        }
        const { result } = await as(caller, async () => [
          await db.persona.updateMany({ data: { label: 'x' }, where: own }),
          await db.personaReference.deleteMany({
            where: { organizationId: org, personaId: persona.everyone },
          }),
          await db.libraryElement.updateMany({
            data: { isDeleted: true },
            where: { id: element['el-everyone'], organizationId: org },
          }),
          await db.libraryElementReference.deleteMany({
            where: { elementId: element['el-everyone'], organizationId: org },
          }),
        ]);
        expect(result).toEqual(Array.from({ length: 4 }, () => ({ count: 0 })));
      });

      // A POST, or the content of an update, may name a shared picture, so these
      // actions have only the limit on the queries to stop them.
      describe('a request that names a shared picture', () => {
        const shared = ['everyone', 'el-everyone'];
        const names = () => shared.map((name) => image[name]);
        const editor = () => ({
          brandId: brandB,
          userIds: [actors[caller].userId],
        });
        const state = async () =>
          await raw.ingredient.findMany({
            orderBy: { id: 'asc' },
            select: {
              brandId: true,
              folderId: true,
              id: true,
              isDeleted: true,
              postLinks: { select: { postId: true } },
              tags: { select: { id: true } },
              updatedAt: true,
            },
            where: { id: { in: names() } },
          });
        /** Runs the action on a file of brand B and on both shared pictures. */
        const change = async <T>(
          work: (ids: string[], own: string) => Promise<T>,
        ) => {
          const own = await createImage(`changed-by-${caller}`, brandB);
          await raw.ingredient.update({
            data: { userId: actors[caller].userId },
            where: { id: own },
          });
          const before = await state();
          const ids = [own, ...names()];
          const response = await as(caller, () => work(ids, own), ids);
          expect(await state()).toEqual(before);
          const file = await raw.ingredient.findUniqueOrThrow({
            include: { tags: true },
            where: { id: own },
          });
          return { ...response, file, own };
        };

        it('puts only its own file in the trash and brings only that back', async () => {
          const files = new IngredientsService(db, createMockLogger(), {
            get: () => {
              throw new Error('not provided');
            },
          } as never);
          const params = (ids: string[]) => ({
            editor: { brandId: brandB, userId: actors[caller].userId },
            ids,
            organizationId: org,
          });

          const { own, result } = await change(async (ids) => ({
            deleted: await files.bulkSoftDeleteScoped(params(ids)),
            restored: await files.bulkRestoreScoped(params(ids)),
          }));

          expect(result).toEqual({
            deleted: { deleted: [own], failed: names() },
            restored: { failed: names(), restored: [own] },
          });
        });

        it('moves only its own file', async () => {
          const target = randomUUID();
          await raw.brand.create({
            data: {
              id: target,
              label: 'Target',
              organizationId: org,
              slug: target,
              userId: owner,
            },
          });
          const moves = new IngredientBrandMoveService(
            db,
            // Who may move files where is not what this checks.
            { assert: async () => undefined } as never,
            { findMembershipRoleKey: async () => MemberRole.CREATOR } as never,
            createMockLogger(),
          );

          const { file, own, result } = await change((ids) =>
            moves.moveToBrand({
              actor: actors[caller],
              editor: editor(),
              ids,
              organizationId: org,
              targetBrandId: target,
            }),
          );

          expect(result.moved.map(({ id }) => id)).toEqual([own]);
          expect(result.refused).toEqual(
            names().map((id) => ({ id, reason: 'not_found' })),
          );
          expect(file.brandId).toBe(target);
        });

        it('tags only its own file', async () => {
          const { id: tagId } = await raw.tag.create({
            data: { label: 'Tag', organizationId: org, userId: owner },
          });
          const tags = new IngredientTagsService(db, createMockLogger());

          const { file } = await change((ids) =>
            tags.bulkSetTag({
              action: TagBulkAction.ADD,
              editor: editor(),
              ids,
              organizationId: org,
              tagId,
            }),
          );

          expect(file.tags.map(({ id }) => id)).toEqual([tagId]);
        });

        it('files only its own file in a folder', async () => {
          const { id: folderId } = await raw.folder.create({
            data: {
              brandId: brandB,
              label: `Folder ${caller}`,
              organizationId: org,
              userId: owner,
            },
          });
          const sorting = new LibraryAutoSortService(
            db,
            { invalidateByTags: async () => 0 } as never,
            {} as never,
            {} as never,
            {} as never,
            createMockLogger(),
          );

          const { file, own, result } = await change((ids) =>
            sorting.apply(
              {
                brandId: brandB,
                editor: editor(),
                organizationId: org,
                userId: actors[caller].userId,
              },
              [{ folderId, ingredientIds: ids }],
            ),
          );

          expect(result.moves).toEqual([{ folderId, ingredientIds: [own] }]);
          expect(result.skippedIds).toEqual(names());
          expect(file.folderId).toBe(folderId);
        });

        it('attaches and publishes only its own file', async () => {
          const posts = new PostsService(db, createMockLogger(), {
            completeMissions: async () => [],
          } as never);
          const draft = (ingredients: string[]) =>
            posts.create({
              brandId: brandB,
              description: 'A post',
              ingredients,
              label: 'A post',
              organizationId: org,
              platform: CredentialPlatform.INSTAGRAM,
              targetExecutionState: TargetExecutionState.DRAFT,
              userId: actors[caller].userId,
            } as Parameters<PostsService['create']>[0]);

          expect((await change((_ids, own) => draft([own]))).status).toBe(200);
          for (const id of names()) {
            const { failure, status } = await change((_ids, own) =>
              draft([own, id]),
            );
            expect(status).toBe(400);
            expect(refusal(failure)).toContain(`Ingredient ${id}`);
          }
        });

        it('changes only its own file when an update names one inside a list', async () => {
          const own = await createImage(`updated-by-${caller}`, brandB);
          await raw.ingredient.update({
            data: { sources: { connect: names().map((id) => ({ id })) } },
            where: { id: own },
          });
          const before = await state();
          const change = { isDeleted: true };

          for (const id of names()) {
            const attempts: Array<[string, () => Promise<unknown>]> = [
              [
                'by id',
                () =>
                  db.ingredient.update({
                    data: change,
                    where: { id, organizationId: org },
                  }),
              ],
              [
                'through its own file',
                () =>
                  db.ingredient.update({
                    data: {
                      sources: { update: { data: change, where: { id } } },
                    },
                    where: { id: own, organizationId: org },
                  }),
              ],
            ];
            for (const [name, attempt] of attempts) {
              let failure: unknown;
              route.work = async () =>
                await runWithTenantContext(
                  { organizationId: org },
                  async () => {
                    await attempt().catch((error: unknown) => {
                      failure = error;
                    });
                    return 'reached';
                  },
                );
              const response = await request(app.getHttpServer())
                .patch(`/work/${own}`)
                .set('x-actor', caller)
                .send({ references: [{ id }] });

              expect(response.body, name).toEqual({ result: 'reached' });
              expect(failure, name).toMatchObject({ code: 'P2025' });
              expect(await state(), name).toEqual(before);
            }
          }
        });
      });

      it('plans content with a shared character and drafts its posts', async () => {
        const drafts = () =>
          raw.post.count({
            where: { brandId: brandB, personaId: persona.everyone },
          });
        const before = await drafts();
        const plan = (name: string) =>
          as(caller, async () => {
            const planner = new PersonaContentPlanService(
              createMockLogger(),
              personas,
              {
                create: async ({
                  brandId,
                  description,
                  organizationId,
                  personaId,
                  userId,
                }: Record<string, string>) =>
                  db.post.create({
                    data: {
                      brandId,
                      description,
                      organizationId,
                      personaId,
                      userId,
                    },
                  }),
              } as never,
              { assertAccess: async () => undefined } as never,
            );
            const input = {
              brandId: brandB,
              credentialId: 'credential',
              days: 2,
              organizationId: org,
              personaId: persona[name],
              userId: member,
            };
            const { entries } = await planner.generateContentPlan(input);
            return planner.createDraftPosts(input, entries);
          });

        expect(await plan('everyone')).toMatchObject({
          result: 2,
          status: 200,
        });
        expect((await plan('private')).status).toBe(404);
        expect((await drafts()) - before).toBe(2);
      });

      it.each([
        ["the character's own picture", 'everyone', 'everyone'],
        [
          'an image of its brand made with it',
          'made-with-everyone',
          'everyone',
        ],
      ])(
        'runs a saved plan on %s and links the result to the character',
        async (_label, reference, character) => {
          const { result, status } = await as(caller, () =>
            runPlanStep(image[reference]),
          );

          expect(status).toBe(200);
          const { ingredientId } = result as { ingredientId: string };
          expect(
            await raw.ingredient.findUniqueOrThrow({
              select: { brandId: true, personaId: true },
              where: { id: ingredientId },
            }),
          ).toEqual({ brandId: brandB, personaId: persona[character] });
        },
      );

      it('runs no saved plan on an image made with a hidden character', async () => {
        const { status } = await as(caller, () =>
          runPlanStep(image['made-with-private']),
        );

        expect(status).toBe(404);
      });

      it('is told a handle is taken in any brand, and not where or by whom', async () => {
        const take = (handle: string, availabilityMode = OWNING_BRAND) =>
          as(caller, () =>
            personas.assertNoHandleCollision({
              availability: { availabilityMode, availableBrandIds: [] },
              handle,
              organizationId: org,
              owningBrandId: brandB,
            }),
          );

        // A private handle of brand A only matters to a character it would meet.
        expect((await take('private')).status).toBe(200);
        for (const { failure } of [
          await take('everyone'),
          await take('el-everyone'),
          await take('private', ALL_BRANDS),
          await take('el-private', ALL_BRANDS),
        ]) {
          const message = refusal(failure);
          expect(message).toContain('is already taken');
          expect(message).not.toMatch(/Secret brand|Character |Element /);
        }
      });

      it('cannot use a file of its own brand that is a hidden character', async () => {
        const hidden = `hidden-${caller}`;
        await createCharacter(hidden, { imageBrandId: brandB });

        const { failure, status } = await as(caller, generate(image[hidden]), [
          image[hidden],
        ]);

        expect(status).toBe(404);
        expect(refusal(failure)).toContain('Reference image');
        expect(refusal(failure)).not.toMatch(/hidden|Secret brand/);
      });
    },
  );

  describe('work a limited key saved before keys could use shared characters', () => {
    /** Runs `work` the way a run stored without shared characters does. */
    const asSaved = <T>(work: () => Promise<T>) =>
      as('key', () => runWithBrandLimit([brandB], work));

    it('keeps to the characters and elements of brand B', async () => {
      const { result } = await asSaved(async () => ({
        elements: await elementHandles(),
        mentions: await mentions(),
      }));

      expect(result).toEqual({ elements: ['el-own:1'], mentions: ['own:1'] });
    });

    it.each(['everyone', 'selected', 'el-everyone', 'plain'])(
      'makes nothing from the %s picture',
      async (name) => {
        const { result } = await asSaved(generate(image[name]));

        expect(result).toEqual({ sources: [] });
      },
    );
  });

  describe('a workflow step that names the picture of an element', () => {
    const helper = new WorkflowEngineExecutorHelperService(
      asConfigService({ ingredientsEndpoint: 'https://media.test' }),
      undefined,
      undefined,
      {
        findOneSelect: async (
          where: Record<string, unknown>,
          select: Record<string, boolean>,
        ) =>
          await db.ingredient.findFirst({
            select: { ...select, id: true },
            where: { ...where, isDeleted: false },
          }),
      } as never,
    );
    const useInWorkflow = (name: string) => async () => {
      const { availableAvatarIds } = await admit([image[name]]);
      return await resolveWorkflowMediaReference(
        helper,
        { availableAvatarIds, brandId: brandB, organizationId: org },
        image[name],
        IngredientCategory.IMAGE,
      );
    };

    it.each(
      (['owner', 'member', 'key'] as const).flatMap((actor) =>
        ['el-everyone', 'el-selected'].map((name) => ({ actor, name })),
      ),
    )('accepts $name from $actor', async ({ actor, name }) => {
      const { result } = await as(actor, useInWorkflow(name));

      expect(result).toContain(image[name]);
    });

    it.each(
      (['owner', 'member', 'key'] as const).flatMap((actor) =>
        ['el-private', 'el-narrowed', 'el-deleted', 'plain'].map((name) => ({
          actor,
          name,
        })),
      ),
    )('refuses $name from $actor', async ({ actor, name }) => {
      const { status } = await as(actor, useInWorkflow(name));

      expect(status).not.toBe(200);
    });
  });

  it('leaves an owner as they were', async () => {
    const { result } = await as(
      'owner',
      async () => ({
        elements: await elementHandles(),
        files: (await readImages([image.plain, image.private])).length,
        mentions: await mentions(),
      }),
      [image.plain],
    );

    expect(result).toEqual({
      elements: SHARED.map((handle) => `el-${handle}`),
      files: 2,
      mentions: [...SHARED, ...GRANTED].sort(),
    });
    const { failure } = await as('owner', () =>
      personas.assertNoHandleCollision({
        availability: { availabilityMode: OWNING_BRAND, availableBrandIds: [] },
        handle: 'everyone',
        organizationId: org,
        owningBrandId: brandB,
      }),
    );
    expect(refusal(failure)).toContain(
      String.raw`already exists in Own brand: \"Character everyone\"`,
    );
  });
});
