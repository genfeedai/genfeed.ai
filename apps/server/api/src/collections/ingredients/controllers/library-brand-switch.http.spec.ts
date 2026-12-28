/**
 * HTTP-level proof of which brand a Library read accepts while a brand switch
 * is still being saved (#14626). The controllers, assigned-brands guard,
 * brand-limit interceptor and brand-access service are the real ones;
 * authentication and the database rows are stand-ins.
 */

import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { ContentEvaluationProjectionService } from '@api/collections/evaluations/services/content-evaluation-projection.service';
import { FoldersService } from '@api/collections/folders/services/folders.service';
import { IngredientsController } from '@api/collections/ingredients/controllers/ingredients.controller';
import { IngredientGenerationCancellationService } from '@api/collections/ingredients/services/ingredient-generation-cancellation.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { TagsController } from '@api/collections/tags/controllers/tags.controller';
import { TagsService } from '@api/collections/tags/services/tags.service';
import { AssetAccessGuard } from '@api/guards/asset-access.guard';
import { AssignedBrandsGuard } from '@api/helpers/guards/assigned-brands/assigned-brands.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { BrandLimitInterceptor } from '@api/helpers/interceptors/brand-limit/brand-limit.interceptor';
import { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { MemberRole } from '@genfeedai/contracts';
import { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type {
  CanActivate,
  ExecutionContext,
  INestApplication,
} from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';

const runtime = vi.hoisted(() => ({ cloud: true }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => runtime.cloud,
}));

const ORG = 'org-1';
/** The brand still saved on the member while the switch is on its way. */
const SAVED = 'clh1111111111111111111111';
const SWITCHED_TO = 'clh2222222222222222222222';
const UNASSIGNED = 'clh3333333333333333333333';
const OTHER_ORG_BRAND = 'clh4444444444444444444444';
const LIVE_BRANDS = [SAVED, SWITCHED_TO, UNASSIGNED];

type Membership = { brandIds: string[]; role: MemberRole };
const state: {
  keyBrandIds?: string[];
  membership: Membership | null;
} = { membership: null };

type BrandWhere = {
  /** Absent when the guard looks for a named record outside the brands. */
  AND?: [{ id?: { in: string[] } }, { id: string }];
  organizationId: string;
};

const prisma = asPrismaService({
  brand: {
    findFirst: async ({ where }: { where: BrandWhere }) => {
      if (!where.AND) return null;
      const [access, { id }] = where.AND;
      const isReachable = access.id?.in.includes(id) ?? true;
      return where.organizationId === ORG &&
        LIVE_BRANDS.includes(id) &&
        isReachable
        ? { id }
        : null;
    },
  },
  member: {
    findFirst: async () =>
      state.membership && {
        brands: state.membership.brandIds.map((id) => ({ id })),
        role: { key: state.membership.role },
      },
  },
  credential: { findFirst: async () => null },
  ingredient: { findFirst: async () => null },
  post: { findFirst: async () => null },
  organization: {
    findFirst: async () => ({
      apiKeys: [
        { metadata: { allowedBrandIds: state.keyBrandIds }, scopes: [] },
      ],
      id: ORG,
    }),
  },
});

class SignedInGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    context.switchToHttp().getRequest().user = {
      brandId: SAVED,
      id: 'user-1',
      organizationId: ORG,
      userId: 'user-1',
      ...(state.keyBrandIds && {
        allowedBrandIds: state.keyBrandIds,
        apiKeyId: 'key-1',
        isApiKey: true,
      }),
    };
    return true;
  }
}

/** The brand each Library read reached the database layer with. */
const read: unknown[] = [];
const evaluatedFor: unknown[] = [];
const allow = { canActivate: () => true };

describe('Library reads around a brand switch', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [IngredientsController, TagsController],
      providers: [
        BrandAccessService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: IngredientsService,
          useValue: {
            findAll: async (query: {
              where: { AND: Array<{ brandId?: unknown }> };
            }) => {
              read.push(
                query.where.AND.find((branch) => 'brandId' in branch)?.brandId,
              );
              return { docs: [] };
            },
            getLibrarySummary: async (
              _organizationId: string,
              where: { brandId?: unknown },
            ) => {
              read.push(where.brandId);
              return { total: 0 };
            },
          },
        },
        {
          provide: TagsService,
          useValue: {
            listLibraryTags: async (scope: { brandId: unknown }) => {
              read.push(scope.brandId);
              return [];
            },
          },
        },
        {
          provide: ContentEvaluationProjectionService,
          useValue: {
            attachToPage: async (page: object, scope: { brandId: unknown }) => {
              evaluatedFor.push(scope.brandId);
              return page;
            },
          },
        },
        { provide: ConfigService, useValue: { ingredientsEndpoint: '' } },
        { provide: FoldersService, useValue: {} },
        { provide: IngredientGenerationCancellationService, useValue: {} },
        { provide: LoggerService, useValue: createMockLogger() },
        { provide: MediaUrlService, useValue: {} },
        { provide: MembersService, useValue: {} },
        { provide: APP_GUARD, useClass: SignedInGuard },
        { provide: APP_GUARD, useClass: AssignedBrandsGuard },
        { provide: APP_INTERCEPTOR, useClass: BrandLimitInterceptor },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue(allow)
      .overrideGuard(AssetAccessGuard)
      .useValue(allow)
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    runtime.cloud = true;
    state.keyBrandIds = undefined;
    state.membership = {
      brandIds: [SAVED, SWITCHED_TO],
      role: MemberRole.CREATOR,
    };
    read.length = 0;
    evaluatedFor.length = 0;
  });

  describe.each(['/ingredients', '/ingredients/summary', '/tags/library'])(
    'GET %s',
    (path) => {
      const get = (brandId: string) =>
        request(app.getHttpServer()).get(path).query({ brandId });

      const expectRefused = async (brandId: string, status: number) => {
        expect((await get(brandId)).status).toBe(status);
        expect(read).toEqual([]);
      };

      it('reads the brand a member with several brands just switched to', async () => {
        expect((await get(SWITCHED_TO)).status).toBe(200);
        expect(read).toEqual([SWITCHED_TO]);
      });

      it('still reads the saved brand', async () => {
        expect((await get(SAVED)).status).toBe(200);
        expect(read).toEqual([SAVED]);
      });

      it.each([MemberRole.OWNER, MemberRole.ADMIN])(
        'reads any brand of the organization for an %s',
        async (role) => {
          state.membership = { brandIds: [], role };
          expect((await get(UNASSIGNED)).status).toBe(200);
          expect(read).toEqual([UNASSIGNED]);
        },
      );

      it('refuses a brand the member is not assigned to', async () => {
        await expectRefused(UNASSIGNED, 404);
      });

      it('refuses another brand to a member without any brand', async () => {
        state.membership = { brandIds: [], role: MemberRole.CREATOR };
        await expectRefused(SWITCHED_TO, 403);
      });

      it('refuses an owner a brand of another organization', async () => {
        state.membership = { brandIds: [], role: MemberRole.OWNER };
        await expectRefused(OTHER_ORG_BRAND, 403);
      });

      it.each([SAVED, SWITCHED_TO])(
        'refuses a removed member, brand %s',
        async (brandId) => {
          state.membership = null;
          await expectRefused(brandId, 403);
        },
      );

      it('keeps an API key limited to some brands on its active brand', async () => {
        state.membership = { brandIds: [], role: MemberRole.OWNER };
        state.keyBrandIds = [SAVED, SWITCHED_TO];
        await expectRefused(SWITCHED_TO, 403);
        expect((await get(SAVED)).status).toBe(200);
        expect(read).toEqual([SAVED]);
      });

      it('still refuses a limited key that may use shared characters', async () => {
        state.keyBrandIds = [SAVED, SWITCHED_TO];
        vi.spyOn(
          app.get(BrandAccessService),
          'assignedBrandLimit',
        ).mockResolvedValueOnce({
          brandIds: state.keyBrandIds,
          sharedCharactersIn: ORG,
        });
        await expectRefused(SWITCHED_TO, 403);
      });

      it('reads any live brand of a self-hosted install, no other', async () => {
        runtime.cloud = false;
        await expectRefused(OTHER_ORG_BRAND, 403);
        expect((await get(UNASSIGNED)).status).toBe(200);
        expect(read).toEqual([UNASSIGNED]);
      });
    },
  );

  it('shows the evaluations of the brand that was asked for', async () => {
    await request(app.getHttpServer())
      .get('/ingredients')
      .query({ brandId: SWITCHED_TO })
      .expect(200);
    expect(evaluatedFor).toEqual([SWITCHED_TO]);
  });
});
