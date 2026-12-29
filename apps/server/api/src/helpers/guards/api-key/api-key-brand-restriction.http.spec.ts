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
import { AssetsIngestionController } from '@api/collections/assets/controllers/operations/assets-ingestion.controller';
import { AssetIngestionService } from '@api/collections/assets/services/asset-ingestion.service';
import { RequestContextMiddleware } from '@api/common/middleware/request-context.middleware';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { ApiKeyAuthGuard } from '@api/helpers/guards/api-key/api-key.guard';
import { CombinedAuthGuard } from '@api/helpers/guards/combined-auth/combined-auth.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ActionOrigin,
  ApiKeyCategory,
  ApiKeyScope,
} from '@genfeedai/contracts';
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
  gf_test_defaulted: { allowedBrandIds: [OWN_BRAND, SIBLING_BRAND] },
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
  NOT?: unknown;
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
const SIBLING_ACCOUNT = record('siblingaccount', SIBLING_BRAND);
const UNBRANDED_ACCOUNT = record('unbrandedaccount', null);
const TRASHED_INGREDIENT = record('trashedingredient', SIBLING_BRAND, true);

/** The other brand's picture of a character it shares. */
const SHARED_PICTURE = record('sharedpicture', SIBLING_BRAND);

function table(rows: StoredRecord[]) {
  return {
    findFirst: async ({ where }: { where: RecordWhere }) =>
      rows.find(
        (row) =>
          where.id.in.includes(row.id) &&
          !(where.NOT && row === SHARED_PICTURE) &&
          row.organizationId === where.organizationId &&
          where.OR.some((arm) => arm.isDeleted === row.isDeleted) &&
          !(row.brandId === null && where.brandId.not === null) &&
          !where.brandId.notIn.includes(row.brandId ?? ''),
      ) ?? null,
  };
}

/** The default brand a key was minted with; the others have none. */
const KEY_DEFAULT_BRANDS: Record<string, string> = {
  gf_test_defaulted: SIBLING_BRAND,
};

function storedKey(
  metadata: Record<string, unknown> | null,
  defaultBrandId: string | null = null,
): ApiKeyDocument {
  return {
    allowedIps: [],
    category: ApiKeyCategory.GENFEEDAI,
    defaultBrandId,
    expiresAt: null,
    id: 'key-1',
    isRevoked: false,
    key: 'hashed',
    metadata,
    organizationId: 'org-1',
    rateLimit: 60,
    scopes: [
      'admin',
      'brands:read',
      'brands:write',
      'images:read',
      'images:create',
    ],
    userId: 'user-1',
  } as unknown as ApiKeyDocument;
}

const fakePrisma = {
  brand: {
    findFirst: async ({
      where,
    }: {
      where: { id: { in: string[]; notIn: string[] } };
    }) => {
      const id = [...LIVE_BRANDS].find(
        (brandId) =>
          where.id.in.includes(brandId) && !where.id.notIn.includes(brandId),
      );
      return id ? { id } : null;
    },
  },
  credential: table([SIBLING_ACCOUNT, UNBRANDED_ACCOUNT]),
  ingredient: table([
    SIBLING_INGREDIENT,
    SHARED_INGREDIENT,
    SHARED_PICTURE,
    TRASHED_INGREDIENT,
  ]),
  post: table([OWN_POST, SIBLING_POST]),
};

const createUpload = vi.fn(async () => ({ id: testId('asset') }));

const apiKeysService = {
  findRecordOutsideBrands: ApiKeysService.prototype.findRecordOutsideBrands,
  prisma: fakePrisma,
  canSwitchOrganizations: () => false,
  checkRateLimit: async () => ({
    allowed: true,
    limit: 60,
    retryAfterSeconds: 0,
  }),
  findByKey: async (plainKey: string) =>
    plainKey in KEY_METADATA
      ? storedKey(KEY_METADATA[plainKey], KEY_DEFAULT_BRANDS[plainKey])
      : null,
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
  resolveValidDefaultBrandId: async (
    _organizationId: string,
    defaultBrandId: string | null,
  ) => defaultBrandId ?? undefined,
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
@RequiredScopes(ApiKeyScope.BRANDS_READ)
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
      defaultBrandId: user.defaultBrandId ?? null,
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
      controllers: [BrandProbeController, AssetsIngestionController],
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
        { provide: PrismaService, useValue: fakePrisma },
        { provide: AssetIngestionService, useValue: { createUpload } },
        { provide: RolesGuard, useValue: { canActivate: () => true } },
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
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    createUpload.mockClear();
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
      defaultBrandId: null,
    });
  });

  it('tells a key default apart from the brand it acts on', async () => {
    const response = await request(app.getHttpServer())
      .get('/images')
      .set('Authorization', 'Bearer gf_test_defaulted');

    expect(response.body).toMatchObject({
      actingBrandId: SIBLING_BRAND,
      defaultBrandId: SIBLING_BRAND,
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
      defaultBrandId: null,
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
    [
      'an account field',
      'post',
      '/images',
      { credentialId: SIBLING_ACCOUNT.id },
      'Credential',
    ],
    [
      'an account filter',
      'get',
      `/images?credentialId=${SIBLING_ACCOUNT.id}`,
      undefined,
      'Credential',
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

  it('lets a restricted key make things from a shared picture, not open or change it', async () => {
    const { id } = SHARED_PICTURE;
    const http = request(app.getHttpServer());
    const key = ['Authorization', 'Bearer gf_test_restricted'] as const;

    const made = await http
      .post('/images')
      .set(...key)
      .send({ references: [id] });
    const read = await http.get(`/ingredients/batch?ids=${id}`).set(...key);
    const changed = await http
      .patch('/posts/batch')
      .set(...key)
      .send({ ids: [id] });

    expect([made.status, read.status, changed.status]).toEqual([201, 404, 404]);
  });

  it('lets a restricted key send its own, shared and unrelated ids', async () => {
    const response = await request(app.getHttpServer())
      .post('/images')
      .set('Authorization', 'Bearer gf_test_restricted')
      .send({
        brandId: OWN_BRAND,
        folderId: testId('somefolder'),
        accountIds: [testId('somecredential'), UNBRANDED_ACCOUNT.id],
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

  /** A 1x1 PNG, so the upload passes the file checks. */
  const PIXEL = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpOIwAAAABJRU5ErkJggg==',
    'base64',
  );

  function upload(key: string, fields: Record<string, string>) {
    const form = request(app.getHttpServer())
      .post('/assets/upload')
      .set('Authorization', `Bearer ${key}`);
    for (const [field, value] of Object.entries(fields)) {
      form.field(field, value);
    }
    return form.attach('file', PIXEL, {
      contentType: 'image/png',
      filename: 'logo.png',
    });
  }

  it.each([
    ['a brand parent', 'parentId', SIBLING_BRAND, 'Brand'],
    ['a brand field', 'brandId', SIBLING_BRAND, 'Brand'],
    ['an ingredient parent', 'parentId', SIBLING_INGREDIENT.id, 'Ingredient'],
  ])(
    'refuses a multipart upload naming a sibling brand in %s',
    async (_label, field, value, kind) => {
      const response = await upload('gf_test_restricted', { [field]: value });

      expect(response.status).toBe(404);
      expect(response.body.detail).toBe(`${kind} not found`);
      expect(createUpload).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['a restricted key for its own brand', 'gf_test_restricted', OWN_BRAND],
    ['a key without a limit for any brand', 'gf_test_open', SIBLING_BRAND],
  ])('takes a multipart upload from %s', async (_label, key, parentId) => {
    const response = await upload(key, { parentId, parentType: 'BRAND' });

    expect(response.status).toBe(201);
    expect(createUpload).toHaveBeenCalledTimes(1);
  });

  it('answers 404 for a sibling brand named by an id in any field', async () => {
    const response = await request(app.getHttpServer())
      .post('/images')
      .set('Authorization', 'Bearer gf_test_restricted')
      .send({ parentId: SIBLING_BRAND, parentType: 'BRAND' });

    expect(response.status).toBe(404);
    expect(response.body.detail).toBe('Brand not found');
  });
});
