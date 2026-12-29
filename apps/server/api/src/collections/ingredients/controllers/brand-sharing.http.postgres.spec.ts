import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { FoldersService } from '@api/collections/folders/services/folders.service';
import { IngredientsController } from '@api/collections/ingredients/controllers/ingredients.controller';
import { IngredientsOperationsController } from '@api/collections/ingredients/controllers/ingredients-operations.controller';
import { IngredientGenerationCancellationService } from '@api/collections/ingredients/services/ingredient-generation-cancellation.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { MediaDeliveryController } from '@api/services/media-urls/media-delivery.controller';
import { MediaDerivativePreparationService } from '@api/services/media-urls/media-derivative-preparation.service';
import { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { RateLimitGuard } from '@api/shared/guards/rate-limit/rate-limit.guard';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  AssetScope,
  IngredientCategory,
  IngredientStatus,
  MemberRole,
  MetadataExtension,
} from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import { ConfigService } from '@libs/config/config.service';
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
 * What a brand's team sees of each other's pictures, through the real list,
 * preview, update and delete routes against PostgreSQL (#15002).
 */
describe.skipIf(!connectionString)('Sharing pictures on a brand', () => {
  const raw = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const org = randomUUID();
  const brandA = randomUUID();
  const brandB = randomUUID();
  const creator = randomUUID();
  const teammate = randomUUID();
  const admin = randomUUID();
  const outsider = randomUUID();
  const users = [creator, teammate, admin, outsider];

  const session = (userId: string, brandId: string): AuthenticatedUser =>
    ({
      brandId,
      id: userId,
      organizationId: org,
      userId,
    }) as AuthenticatedUser;
  const actors = {
    admin: session(admin, brandA),
    creator: session(creator, brandA),
    // Works on brand B only.
    outsider: session(outsider, brandB),
    teammate: session(teammate, brandA),
  };
  type Actor = keyof typeof actors;

  let guarded: PrismaService;
  let ingredients: IngredientsService;
  let app: INestApplication;

  @Injectable()
  class HeaderAuthGuard implements CanActivate {
    canActivate(context: ExecutionContext): boolean {
      const req = context.switchToHttp().getRequest();
      req.user = actors[req.headers['x-actor'] as Actor];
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

  const http = () => request(app.getHttpServer());
  const listed = async (actor: Actor): Promise<string[]> => {
    const response = await http()
      .get('/ingredients')
      .set('x-actor', actor)
      .expect(200);
    return response.body.data.map((row: { id: string }) => row.id);
  };
  const previewStatus = async (actor: Actor, id: string): Promise<number> =>
    (
      await http()
        .post(`/ingredients/${id}/original-grant`)
        .set('x-actor', actor)
    ).status;
  const patch = (actor: Actor, id: string, body: Record<string, unknown>) =>
    http().patch(`/ingredients/${id}`).set('x-actor', actor).send(body);
  const remove = (actor: Actor, id: string) =>
    http().delete(`/ingredients/${id}`).set('x-actor', actor);
  const read = (id: string) =>
    raw.ingredient.findUniqueOrThrow({
      select: {
        folderId: true,
        isDeleted: true,
        isFavorite: true,
        scope: true,
      },
      where: { id },
    });

  /** A picture made the way every generation and upload makes one. */
  const picture = async (scope?: AssetScope): Promise<string> => {
    const metadata = await raw.metadata.create({
      data: { extension: MetadataExtension.PNG, label: 'Padel court' },
      select: { id: true },
    });
    const row = await runWithTenantContext({ organizationId: org }, () =>
      ingredients.create({
        brandId: brandA,
        category: IngredientCategory.IMAGE,
        metadataId: metadata.id,
        organizationId: org,
        s3Key: `ingredients/images/${randomUUID()}.png`,
        ...(scope ? { scope } : {}),
        status: IngredientStatus.UPLOADED,
        userId: creator,
      } as never),
    );
    return row.id;
  };

  beforeAll(async () => {
    const config = asConfigService({
      get: (key: string) =>
        ({ DATABASE_URL: connectionString })[key as 'DATABASE_URL'],
      ingredientsEndpoint: 'https://cdn.test/ingredients',
      isAuthorizedMediaDeliveryEnabled: false,
      mediaUrlConfig: { cdnUrl: 'https://cdn.test' },
    });
    guarded = new PrismaService(config);
    const logger = createMockLogger();

    await raw.user.createMany({
      data: users.map((id) => ({ handle: id, id })),
    });
    await raw.organization.create({
      data: { id: org, label: org, slug: org, userId: admin },
    });
    await raw.brand.createMany({
      data: [brandA, brandB].map((id) => ({
        id,
        label: id,
        organizationId: org,
        slug: id,
        userId: admin,
      })),
    });
    for (const [userId, key, brandId] of [
      [creator, MemberRole.CREATOR, brandA],
      [teammate, MemberRole.CREATOR, brandA],
      [admin, MemberRole.ADMIN, brandA],
      [outsider, MemberRole.CREATOR, brandB],
    ] as const) {
      // Roles are shared reference rows: upserted, never deleted.
      const role = await raw.role.upsert({
        create: { key, label: key },
        update: {},
        where: { key },
      });
      await raw.member.create({
        data: {
          brands: { connect: [{ id: brandId }] },
          currentBrand: { connect: { id: brandId } },
          isActive: true,
          organization: { connect: { id: org } },
          role: { connect: { id: role.id } },
          roleKey: key,
          user: { connect: { id: userId } },
        },
      });
    }

    const module = await Test.createTestingModule({
      controllers: [
        IngredientsController,
        IngredientsOperationsController,
        MediaDeliveryController,
      ],
      providers: [
        IngredientsService,
        AuthorizedMediaUrlService,
        { provide: PrismaService, useValue: guarded },
        { provide: LoggerService, useValue: logger },
        { provide: ConfigService, useValue: config },
        { provide: MediaUrlService, useValue: new MediaUrlService(config) },
        { provide: MediaDerivativePreparationService, useValue: {} },
        { provide: IngredientGenerationCancellationService, useValue: {} },
        { provide: MetadataService, useValue: {} },
        {
          provide: FoldersService,
          useValue: { findOneSelect: async () => ({ brandId: brandA }) },
        },
        { provide: APP_GUARD, useClass: HeaderAuthGuard },
        { provide: APP_INTERCEPTOR, useClass: TenantInterceptor },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.init();
    ingredients = module.get(IngredientsService);
  });

  afterEach(async () => {
    await raw.ingredient.deleteMany({ where: { organizationId: org } });
    await raw.folder.deleteMany({ where: { organizationId: org } });
  });

  afterAll(async () => {
    await app?.close();
    await raw.member.deleteMany({ where: { organizationId: org } });
    await raw.brand.deleteMany({ where: { organizationId: org } });
    await raw.organization.deleteMany({ where: { id: org } });
    await raw.user.deleteMany({ where: { id: { in: users } } });
    await raw.$disconnect();
    await guarded?.$disconnect();
  });

  it('shows a new picture to the brand’s team and to nobody else', async () => {
    const id = await picture();

    await expect(listed('teammate')).resolves.toEqual([id]);
    await expect(listed('outsider')).resolves.toEqual([]);
    await expect(previewStatus('teammate', id)).resolves.toBe(201);
    await expect(previewStatus('outsider', id)).resolves.toBe(404);
  });

  it('keeps an “Only me” picture to its creator, admins included', async () => {
    const id = await picture(AssetScope.USER);

    await expect(listed('creator')).resolves.toEqual([id]);
    await expect(previewStatus('creator', id)).resolves.toBe(201);
    for (const actor of ['teammate', 'admin'] as const) {
      await expect(listed(actor)).resolves.toEqual([]);
      await expect(previewStatus(actor, id)).resolves.toBe(404);
      await remove(actor, id).expect(404);
    }
    await expect(read(id)).resolves.toMatchObject({ isDeleted: false });
  });

  it('stops loading for the team once its creator makes it private', async () => {
    const id = await picture();
    await patch('creator', id, { scope: AssetScope.USER }).expect(200);

    await expect(listed('teammate')).resolves.toEqual([]);
    await expect(previewStatus('teammate', id)).resolves.toBe(404);
  });

  it('lets a teammate star a shared picture but not delete, file or re-share it', async () => {
    const id = await picture();
    const folder = await raw.folder.create({
      data: {
        brandId: brandA,
        label: 'Launch',
        organizationId: org,
        userId: teammate,
      },
      select: { id: true },
    });

    await patch('teammate', id, { isFavorite: true }).expect(200);
    await remove('teammate', id).expect(404);
    await patch('teammate', id, { isDeleted: true }).expect(403);
    await patch('teammate', id, { scope: AssetScope.USER }).expect(403);
    await patch('teammate', id, { folderId: folder.id }).expect(403);

    await expect(read(id)).resolves.toEqual({
      folderId: null,
      isDeleted: false,
      isFavorite: true,
      scope: AssetScope.BRAND,
    });
  });

  it.each(['creator', 'admin'] as const)(
    'lets the %s file and delete a shared picture',
    async (actor) => {
      const id = await picture();
      const folder = await raw.folder.create({
        data: {
          brandId: brandA,
          label: 'Launch',
          organizationId: org,
          userId: creator,
        },
        select: { id: true },
      });

      await patch(actor, id, { folderId: folder.id }).expect(200);
      await remove(actor, id).expect(200);

      await expect(read(id)).resolves.toMatchObject({
        folderId: folder.id,
        isDeleted: true,
      });
    },
  );

  it('refuses a member without access to the brand', async () => {
    const id = await picture();

    await remove('outsider', id).expect(404);
    await patch('outsider', id, { isDeleted: true }).expect(403);

    await expect(read(id)).resolves.toMatchObject({ isDeleted: false });
  });
});
