/**
 * HTTP-level scope check for image generation (#9129): a `gf_` key reaches
 * `POST /images` through the real global `CombinedAuthGuard` and the real
 * `ApiKeyAuthGuard`, the way production registers them as `APP_GUARD`.
 * The route's own guards are replaced by a sentinel that answers 403, so an
 * allowed key proves it got past the scope boundary without skipping them.
 */

import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import type { ApiKeyDocument } from '@api/collections/api-keys/schemas/api-key.schema';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { ImagesOperationsController } from '@api/collections/images/controllers/operations/images-operations.controller';
import { ImageGenerationService } from '@api/collections/images/services/image-generation.service';
import { ImagesService } from '@api/collections/images/services/images.service';
import { TagsService } from '@api/collections/tags/services/tags.service';
import { RequestContextMiddleware } from '@api/common/middleware/request-context.middleware';
import { ApiKeyAuthGuard } from '@api/helpers/guards/api-key/api-key.guard';
import { CombinedAuthGuard } from '@api/helpers/guards/combined-auth/combined-auth.guard';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { ModelsGuard } from '@api/helpers/guards/models/models.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { testMediaTaskModel } from '@api/services/router/media-task-model.fixture';
import { MediaTaskModelService } from '@api/services/router/media-task-model.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import { ActionOrigin, ApiKeyCategory } from '@genfeedai/contracts';
import { API_KEY_ALLOWED_BRANDS_METADATA_KEY } from '@genfeedai/contracts/constants';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import {
  type CallHandler,
  type ExecutionContext,
  ForbiddenException,
  type INestApplication,
  UnauthorizedException,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';

vi.mock('@genfeedai/auth-client/server', () => ({
  isBetterAuthEnabled: () => false,
}));

const OWN_BRAND = 'cm0brandaaaaaaaaaaaaaaaa1';
const OTHER_BRAND = 'cm0brandbbbbbbbbbbbbbbbb1';
const BRAND_KEY = 'gf_test_brand';
const OTHER_BRAND_IMAGE = 'cm0imagebbbbbbbbbbbbbbbb1';

/** The one stored record a request can name: an image of the other brand. */
const ingredients = [
  { brandId: OTHER_BRAND, id: OTHER_BRAND_IMAGE, organizationId: 'org-1' },
];

const KEY_SCOPES: Record<string, string[]> = {
  [BRAND_KEY]: ['images:create'],
  gf_test_create: ['images:create'],
  gf_test_read: ['images:read', 'videos:create'],
};

function storedKey(
  scopes: string[],
  allowedBrandIds?: string[],
): ApiKeyDocument {
  return {
    allowedIps: [],
    category: ApiKeyCategory.GENFEEDAI,
    defaultBrandId: null,
    expiresAt: null,
    id: 'key-1',
    isRevoked: false,
    key: 'hashed',
    metadata: allowedBrandIds
      ? { [API_KEY_ALLOWED_BRANDS_METADATA_KEY]: allowedBrandIds }
      : null,
    organizationId: 'org-1',
    rateLimit: 60,
    scopes,
    userId: 'user-1',
  } as unknown as ApiKeyDocument;
}

const apiKeysService = {
  canSwitchOrganizations: () => false,
  findRecordOutsideBrands: ApiKeysService.prototype.findRecordOutsideBrands,
  prisma: {
    brand: { findFirst: async () => null },
    credential: { findFirst: async () => null },
    ingredient: {
      findFirst: async ({
        where,
      }: {
        where: {
          brandId: { notIn: string[] };
          id: { in: string[] };
          organizationId: string;
        };
      }) =>
        ingredients.find(
          (row) =>
            where.id.in.includes(row.id) &&
            row.organizationId === where.organizationId &&
            !where.brandId.notIn.includes(row.brandId),
        ) ?? null,
    },
    post: { findFirst: async () => null },
  },
  checkRateLimit: async () => ({
    allowed: true,
    limit: 60,
    retryAfterSeconds: 0,
  }),
  findByKey: async (plainKey: string) =>
    KEY_SCOPES[plainKey]
      ? storedKey(
          KEY_SCOPES[plainKey],
          plainKey === BRAND_KEY ? [OWN_BRAND] : undefined,
        )
      : null,
  hasScope: ApiKeysService.prototype.hasScope,
  isActiveMember: async () => true,
  isIpAllowed: () => true,
  isMcpOAuthSession: () => false,
  readMcpAccessMode: () => 'standard',
  resolveActionOrigin: () => ActionOrigin.API,
  resolveAnyBrandId: async () => 'brand-1',
  resolveEffectiveOrganizationId: async () => 'org-1',
  resolveLiveAllowedBrandIds: async (
    _organizationId: string,
    brandIds: string[],
  ) => brandIds,
  resolveValidDefaultBrandId: async () => undefined,
  updateLastUsed: async () => undefined,
};

const ROUTE_GUARD_REACHED = 'route guards reached';
const routeGuardSentinel = {
  canActivate: (_context: ExecutionContext): boolean => {
    throw new ForbiddenException(ROUTE_GUARD_REACHED);
  },
};
const generateImage = vi.fn();

describe('POST /images through the global auth guard', () => {
  let app: INestApplication;

  beforeEach(async () => {
    // Cloud mode: every request needs a credential. Stubbed per test because
    // env stubs are reset after each one, and self-host mode would let a
    // loopback request through on the local identity.
    vi.stubEnv('GENFEED_CLOUD', '1');
    vi.stubEnv('NEXT_PUBLIC_GENFEED_CLOUD', undefined);
    generateImage.mockReset();
    const module = await Test.createTestingModule({
      controllers: [ImagesOperationsController],
      providers: [
        { provide: MediaTaskModelService, useValue: testMediaTaskModel() },
        { provide: ApiKeysService, useValue: apiKeysService },
        ApiKeyAuthGuard,
        {
          provide: BetterAuthGuard,
          useValue: {
            canActivate: () => {
              throw new UnauthorizedException();
            },
          },
        },
        { provide: PrismaService, useValue: {} },
        {
          provide: LoggerService,
          useValue: {
            debug: () => undefined,
            error: () => undefined,
            log: () => undefined,
            warn: () => undefined,
          },
        },
        {
          provide: RequestContextMiddleware,
          useValue: { hydrate: async () => undefined },
        },
        { provide: APP_GUARD, useClass: CombinedAuthGuard },
        { provide: ConfigService, useValue: {} },
        { provide: ActivityRecorderService, useValue: {} },
        { provide: FilesClientService, useValue: {} },
        { provide: ImagesService, useValue: {} },
        { provide: SharedService, useValue: {} },
        { provide: TagsService, useValue: {} },
        { provide: ImageGenerationService, useValue: { generateImage } },
        { provide: AuthorizedMediaUrlService, useValue: {} },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue(routeGuardSentinel)
      .overrideGuard(CreditsGuard)
      .useValue(routeGuardSentinel)
      .overrideGuard(ModelsGuard)
      .useValue(routeGuardSentinel)
      .overrideInterceptor(CreditsInterceptor)
      .useValue({
        intercept: (_context: unknown, next: CallHandler) => next.handle(),
      })
      .compile();

    app = module.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  it('answers 401 for a gf_ key without images:create, before any route guard', async () => {
    const response = await request(app.getHttpServer())
      .post('/images')
      .set('Authorization', 'Bearer gf_test_read')
      .send({});

    expect(response.status).toBe(401);
    expect(response.body.message).toBe('Insufficient permissions');
    expect(generateImage).not.toHaveBeenCalled();
  });

  it('lets a gf_ key with images:create past the scope check to the route guards', async () => {
    const response = await request(app.getHttpServer())
      .post('/images')
      .set('Authorization', 'Bearer gf_test_create')
      .send({});

    expect(response.status).toBe(403);
    expect(response.body.message).toBe(ROUTE_GUARD_REACHED);
    expect(generateImage).not.toHaveBeenCalled();
  });

  describe('with a key limited to one brand', () => {
    const post = (body: object) =>
      request(app.getHttpServer())
        .post('/images')
        .set('Authorization', `Bearer ${BRAND_KEY}`)
        .send(body);
    const jsonApi = (attributes: object) => ({
      data: { attributes, type: 'image' },
    });

    it.each([
      ['a plain body', { brandId: OTHER_BRAND }],
      ['a JSON:API body', jsonApi({ brandId: OTHER_BRAND })],
      [
        'a JSON:API body beside its own brand',
        { brandId: OWN_BRAND, ...jsonApi({ brandId: OTHER_BRAND }) },
      ],
    ])('answers 404 when %s names another brand', async (_case, body) => {
      const response = await post(body);

      expect(response.status).toBe(404);
      expect(generateImage).not.toHaveBeenCalled();
    });

    it("answers 404 when the body names another brand's image", async () => {
      const response = await post({ references: [OTHER_BRAND_IMAGE] });

      expect(response.status).toBe(404);
      expect(generateImage).not.toHaveBeenCalled();
    });

    it.each([
      ['a plain body', { brandId: OWN_BRAND }],
      ['a JSON:API body', jsonApi({ brandId: OWN_BRAND })],
    ])(
      'reaches the route guards when %s names its brand',
      async (_case, body) => {
        const response = await post(body);

        expect(response.status).toBe(403);
        expect(response.body.message).toBe(ROUTE_GUARD_REACHED);
      },
    );
  });

  it('answers 401 for an unknown gf_ key', async () => {
    const response = await request(app.getHttpServer())
      .post('/images')
      .set('Authorization', 'Bearer gf_test_unknown')
      .send({});

    expect(response.status).toBe(401);
  });
});
