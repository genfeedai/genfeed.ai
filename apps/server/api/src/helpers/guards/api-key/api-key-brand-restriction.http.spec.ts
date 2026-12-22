/**
 * HTTP-level brand narrowing for API keys (#9130). A `gf_` key reaches the
 * probe routes through the real global `CombinedAuthGuard` and the real
 * `ApiKeyAuthGuard`. A key limited to one brand reads that brand and gets 404
 * for a sibling brand of the same organization, wherever the request names
 * it; a key without a limit still reaches every brand. The same holds for a
 * post or an ingredient named by id.
 */

import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { ApiKeyDocument } from '@api/collections/api-keys/schemas/api-key.schema';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { RequestContextMiddleware } from '@api/common/middleware/request-context.middleware';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { ApiKeyAuthGuard } from '@api/helpers/guards/api-key/api-key.guard';
import { CombinedAuthGuard } from '@api/helpers/guards/combined-auth/combined-auth.guard';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ActionOrigin, ApiKeyCategory } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Get,
  type INestApplication,
  Param,
  Patch,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';

vi.mock('@genfeedai/auth-client/server', () => ({
  isBetterAuthEnabled: () => false,
}));

const OWN_BRAND = testId('ownbrand');
const SIBLING_BRAND = testId('siblingbrand');
const DELETED_BRAND = testId('deletedbrand');
const LIVE_BRANDS: ReadonlySet<string> = new Set([OWN_BRAND, SIBLING_BRAND]);

const KEY_METADATA: Record<string, Record<string, unknown> | null> = {
  gf_test_gone: { allowedBrandIds: [DELETED_BRAND] },
  gf_test_open: null,
  gf_test_restricted: { allowedBrandIds: [OWN_BRAND] },
};

interface StoredRecord {
  brandId: string | null;
  id: string;
  isDeleted: boolean;
  organizationId: string;
}

interface RecordWhere {
  brandId: { not?: null; notIn: string[] };
  id: { in: string[] };
  OR: Array<{ isDeleted: boolean }>;
  organizationId: string;
}

function record(
  label: string,
  brandId: string | null,
  isDeleted = false,
): StoredRecord {
  return { brandId, id: testId(label), isDeleted, organizationId: 'org-1' };
}

const OWN_POST = record('ownpost', OWN_BRAND);
const SIBLING_POST = record('siblingpost', SIBLING_BRAND);
const SIBLING_INGREDIENT = record('siblingingredient', SIBLING_BRAND);
const SHARED_INGREDIENT = record('sharedingredient', null);
const TRASHED_INGREDIENT = record('trashedingredient', SIBLING_BRAND, true);

function table(rows: StoredRecord[]) {
  return {
    findFirst: async ({ where }: { where: RecordWhere }) =>
      rows.find(
        (row) =>
          where.id.in.includes(row.id) &&
          row.organizationId === where.organizationId &&
          where.OR.some((arm) => arm.isDeleted === row.isDeleted) &&
          !(row.brandId === null && where.brandId.not === null) &&
          !where.brandId.notIn.includes(row.brandId ?? ''),
      ) ?? null,
  };
}

function storedKey(metadata: Record<string, unknown> | null): ApiKeyDocument {
  return {
    allowedIps: [],
    category: ApiKeyCategory.GENFEEDAI,
    defaultBrandId: null,
    expiresAt: null,
    id: 'key-1',
    isRevoked: false,
    key: 'hashed',
    metadata,
    organizationId: 'org-1',
    rateLimit: 60,
    scopes: ['brands:read', 'brands:write', 'images:read', 'images:create'],
    userId: 'user-1',
  } as unknown as ApiKeyDocument;
}

const apiKeysService = {
  findRecordOutsideBrands: ApiKeysService.prototype.findRecordOutsideBrands,
  prisma: {
    ingredient: table([
      SIBLING_INGREDIENT,
      SHARED_INGREDIENT,
      TRASHED_INGREDIENT,
    ]),
    post: table([OWN_POST, SIBLING_POST]),
  },
  canSwitchOrganizations: () => false,
  checkRateLimit: async () => ({
    allowed: true,
    limit: 60,
    retryAfterSeconds: 0,
  }),
  findByKey: async (plainKey: string) =>
    plainKey in KEY_METADATA ? storedKey(KEY_METADATA[plainKey]) : null,
  hasScope: ApiKeysService.prototype.hasScope,
  isActiveMember: async () => true,
  isIpAllowed: () => true,
  isMcpOAuthSession: () => false,
  readMcpAccessMode: () => 'standard',
  resolveActionOrigin: () => ActionOrigin.API,
  resolveAnyBrandId: async () => SIBLING_BRAND,
  resolveEffectiveOrganizationId: async () => 'org-1',
  resolveLiveAllowedBrandIds: async (
    _organizationId: string,
    brandIds: readonly string[],
  ) => brandIds.filter((brandId) => LIVE_BRANDS.has(brandId)),
  resolveValidDefaultBrandId: async () => undefined,
  updateLastUsed: async () => undefined,
};

/** `value` wrapped in `depth` objects. */
function nested(depth: number, value: unknown): unknown {
  let wrapped = value;
  for (let level = 0; level < depth; level += 1) {
    wrapped = { a: wrapped };
  }
  return wrapped;
}

/** `JSON.stringify` recurses, so a very deep body is written by hand. */
function toJson(body: unknown): string {
  let depth = 0;
  let inner = body;
  while (inner && typeof inner === 'object' && 'a' in inner) {
    inner = (inner as { a: unknown }).a;
    depth += 1;
  }
  return `${'{"a":'.repeat(depth)}${JSON.stringify(inner)}${'}'.repeat(depth)}`;
}

@Controller()
class BrandProbeController {
  @Get('brands/:brandId')
  readBrand(@Param('brandId') brandId: string) {
    return { brandId };
  }

  @Patch('brands/:id/agent-config')
  updateBrand(@Param('id') id: string) {
    return { brandId: id };
  }

  @Get('images')
  listImages(
    @Query('brandId') brandId: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return {
      actingBrandId: user.brandId,
      allowedBrandIds: user.allowedBrandIds ?? null,
      brandId: brandId ?? null,
    };
  }

  @Post('images')
  generateImage(@Body() body: { brandId?: string }) {
    return { brandId: body.brandId ?? null };
  }

  @Get('posts/:postId')
  readPost(@Param('postId') postId: string) {
    return { id: postId };
  }

  @Patch('posts/:id')
  updatePost(@Param('id') id: string) {
    return { id };
  }

  @Patch('posts/batch')
  updatePosts() {
    return {};
  }

  @Get('ingredients/batch')
  readIngredients() {
    return {};
  }
}

describe('API keys limited to some brands', () => {
  let app: INestApplication;

  beforeEach(async () => {
    vi.stubEnv('GENFEED_CLOUD', '1');
    vi.stubEnv('NEXT_PUBLIC_GENFEED_CLOUD', undefined);
    const module = await Test.createTestingModule({
      controllers: [BrandProbeController],
      providers: [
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
      ],
    }).compile();

    app = module.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  it('reads its own brand', async () => {
    const response = await request(app.getHttpServer())
      .get(`/brands/${OWN_BRAND}`)
      .set('Authorization', 'Bearer gf_test_restricted');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ brandId: OWN_BRAND });
  });

  it.each([
    ['the brand path', 'get', `/brands/${SIBLING_BRAND}`, undefined],
    [
      'a brands/:id path',
      'patch',
      `/brands/${SIBLING_BRAND}/agent-config`,
      undefined,
    ],
    ['the query', 'get', `/images?brandId=${SIBLING_BRAND}`, undefined],
    ['the body', 'post', '/images', { brandId: SIBLING_BRAND }],
  ] as const)(
    'answers 404 for a sibling brand named in %s',
    async (_where, method, path, body) => {
      const response = await request(app.getHttpServer())
        [method](path)
        .set('Authorization', 'Bearer gf_test_restricted')
        .send(body);

      expect(response.status).toBe(404);
      expect(response.body.detail).toBe('Brand not found');
    },
  );

  it('acts on its own brand when the request names none', async () => {
    const response = await request(app.getHttpServer())
      .get('/images')
      .set('Authorization', 'Bearer gf_test_restricted');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      actingBrandId: OWN_BRAND,
      allowedBrandIds: [OWN_BRAND],
      brandId: null,
    });
  });

  it.each([
    ['its own brand', OWN_BRAND],
    ['a sibling brand', SIBLING_BRAND],
  ])('lets a key without a limit read %s', async (_label, brandId) => {
    const response = await request(app.getHttpServer())
      .get(`/brands/${brandId}`)
      .set('Authorization', 'Bearer gf_test_open');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ brandId });
  });

  it('keeps a key without a limit on the organization-wide brand fallback', async () => {
    const response = await request(app.getHttpServer())
      .get('/images')
      .set('Authorization', 'Bearer gf_test_open');

    expect(response.body).toEqual({
      actingBrandId: SIBLING_BRAND,
      allowedBrandIds: null,
      brandId: null,
    });
  });

  it.each([
    ['the path', 'get', `/posts/${SIBLING_POST.id}`, undefined, 'Post'],
    [
      'a posts/:id path',
      'patch',
      `/posts/${SIBLING_POST.id}`,
      undefined,
      'Post',
    ],
    [
      'the query',
      'get',
      `/ingredients/batch?ids=${SHARED_INGREDIENT.id},${SIBLING_INGREDIENT.id}`,
      undefined,
      'Ingredient',
    ],
    [
      'the body',
      'post',
      '/images',
      { references: [SIBLING_INGREDIENT.id] },
      'Ingredient',
    ],
    [
      'a list in the body',
      'patch',
      '/posts/batch',
      { items: [{ postId: OWN_POST.id }, { postId: SIBLING_POST.id }] },
      'Post',
    ],
    [
      'a restore list',
      'post',
      '/images',
      { ids: [TRASHED_INGREDIENT.id] },
      'Ingredient',
    ],
  ] as const)(
    'answers 404 for a sibling brand record named in %s',
    async (_where, method, path, body, kind) => {
      const response = await request(app.getHttpServer())
        [method](path)
        .set('Authorization', 'Bearer gf_test_restricted')
        .send(body);

      expect(response.status).toBe(404);
      expect(response.body.detail).toBe(`${kind} not found`);
    },
  );

  it.each([
    ['a field the API does not know', { somethingNew: SIBLING_INGREDIENT.id }],
    [
      'a deeply nested value',
      nested(10_000, { anything: [SIBLING_INGREDIENT.id] }),
    ],
    ['a comma-separated value', { tracks: `intro,${SIBLING_INGREDIENT.id}` }],
    ['an object key', { overrides: { [SIBLING_INGREDIENT.id]: true } }],
    [
      'a list longer than one lookup batch',
      {
        anything: [
          ...Array.from({ length: 1500 }, (_, index) => testId(`row${index}`)),
          SIBLING_INGREDIENT.id,
        ],
      },
    ],
  ])('answers 404 for a sibling brand record in %s', async (_label, body) => {
    const response = await request(app.getHttpServer())
      .post('/images')
      .set('Authorization', 'Bearer gf_test_restricted')
      .set('Content-Type', 'application/json')
      .send(toJson(body));

    expect(response.status).toBe(404);
    expect(response.body.detail).toBe('Ingredient not found');
  });

  it('lets a restricted key send its own, shared and unrelated ids', async () => {
    const response = await request(app.getHttpServer())
      .post('/images')
      .set('Authorization', 'Bearer gf_test_restricted')
      .send({
        brandId: OWN_BRAND,
        folderId: testId('somefolder'),
        credentialId: testId('somecredential'),
        parentId: OWN_POST.id,
        references: [SHARED_INGREDIENT.id],
        text: 'compare, contrast and celebrate',
      });

    expect(response.status).toBe(201);
  });

  it.each([
    ['its own post', `/posts/${OWN_POST.id}`],
    [
      'a record with no brand',
      `/ingredients/batch?ids=${SHARED_INGREDIENT.id}`,
    ],
  ])('lets a restricted key read %s', async (_label, path) => {
    const response = await request(app.getHttpServer())
      .get(path)
      .set('Authorization', 'Bearer gf_test_restricted');

    expect(response.status).toBe(200);
  });

  it('lets a key without a limit read a record of any brand', async () => {
    const response = await request(app.getHttpServer())
      .get(`/posts/${SIBLING_POST.id}`)
      .set('Authorization', 'Bearer gf_test_open');

    expect(response.status).toBe(200);
  });

  it('refuses a key whose every allowed brand was deleted', async () => {
    const response = await request(app.getHttpServer())
      .get('/images')
      .set('Authorization', 'Bearer gf_test_gone');

    expect(response.status).toBe(401);
    expect(response.body.message).toBe('API key has no brand left to act on');
  });
});
