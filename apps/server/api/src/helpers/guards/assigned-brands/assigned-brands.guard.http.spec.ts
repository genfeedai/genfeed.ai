import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { isPublicRoute, Public } from '@libs/decorators/public.decorator';
/**
 * HTTP-level proof that analytics and publish routes hold a member to their
 * assigned brands, on queries and on cached reads (#14151). The guard,
 * interceptors and brand-access service are the real ones; only the guard that
 * authenticates and the membership rows are stand-ins.
 */

import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { RedisCacheInterceptor } from '@api/cache/redis/redis-cache.interceptor';
import { Cache } from '@api/helpers/decorators/cache/cache.decorator';
import { RefuseBrandLimitedKeys } from '@api/helpers/decorators/scopes/refuse-brand-limited-keys.decorator';
import { AssignedBrandsGuard } from '@api/helpers/guards/assigned-brands/assigned-brands.guard';
import { BrandLimitInterceptor } from '@api/helpers/interceptors/brand-limit/brand-limit.interceptor';
import { CacheService } from '@api/services/cache/cache.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { MemberRole } from '@genfeedai/contracts';
import {
  getBrandLimit,
  getFullBrandLimit,
} from '@libs/prisma/brand-limit.context';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import {
  type CanActivate,
  Controller,
  Delete,
  type ExecutionContext,
  Get,
  type INestApplication,
  Injectable,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';

const runtime = vi.hoisted(() => ({ cloud: true }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => runtime.cloud,
}));

const BRAND_1 = 'clh1111111111111111111111';
const BRAND_2 = 'clh2222222222222222222222';
const BRAND_3 = 'clh3333333333333333333333';
const ALL_BRANDS = [BRAND_1, BRAND_2, BRAND_3];
/** A file of brand 3, attached to a character shared with every brand. */
const SHARED_PICTURE = 'clh4444444444444444444444';

/** A file of brand 3 that is shared with nobody. */
const OTHER_PICTURE = 'clh5555555555555555555555';
/** A social account connected to a brand the member does not have. */
const OTHER_ACCOUNT = 'clh7777777777777777777777';
const OWN_RECORD = 'clh6666666666666666666666';

const membership = { brandIds: [] as string[], role: MemberRole.USER };
/** The brands the calling API key is limited to; undefined for a browser. */
const apiKey = { brandIds: undefined as string[] | undefined };

@Injectable()
class HeaderAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    // Like the real one: nobody is signed in on a public route.
    if (isPublicRoute(this.reflector, context)) return true;
    const req = context.switchToHttp().getRequest();
    req.context = { brandId: BRAND_3, organizationId: 'org-1' };
    req.user = {
      brandId: BRAND_3,
      id: 'user-1',
      isSuperAdmin: req.headers['x-super-admin'] === 'true',
      organizationId: 'org-1',
      userId: 'user-1',
      ...(apiKey.brandIds && {
        allowedBrandIds: apiKey.brandIds,
        apiKeyId: 'key-1',
        brandId: apiKey.brandIds[0],
        isApiKey: true,
      }),
    };
    return true;
  }
}

type SeenRequest = {
  context: { brandId: string };
  user: { brandId: string };
};

function rowsInReach() {
  const limit = getBrandLimit();
  return ALL_BRANDS.filter((brandId) => limit?.includes(brandId) ?? true);
}

function seen(req: SeenRequest) {
  return {
    contextBrandId: req.context.brandId,
    defaultBrandId: req.user.brandId,
    rows: rowsInReach(),
  };
}

@Controller()
class RowsController {
  @Get('analytics')
  @Cache({ ttl: 60 })
  analytics(@Req() req: SeenRequest) {
    return seen(req);
  }

  @Post('publish')
  publish(@Req() req: SeenRequest) {
    return seen(req);
  }

  @RefuseBrandLimitedKeys()
  @Get('costs')
  costs(@Req() req: SeenRequest) {
    return seen(req);
  }

  @Get('library')
  library(@Req() req: SeenRequest) {
    return seen(req);
  }

  @Post('library')
  make() {
    const limit = getFullBrandLimit();
    return {
      limit: limit?.brandIds,
      sharedCharactersIn: limit?.sharedCharactersIn,
    };
  }

  @Patch('library/:id')
  change() {
    return { isChanged: true };
  }

  @Delete('library')
  discard() {
    return { isDiscarded: true };
  }

  @WithoutBrandLimit('own-account')
  @Get('account')
  account(@Req() req: SeenRequest) {
    return seen(req);
  }

  @Public()
  @Get('public')
  open() {
    return { rows: rowsInReach() };
  }
}

describe('assigned brands over HTTP', () => {
  let app: INestApplication;
  const store = new Map<string, unknown>();

  beforeAll(async () => {
    const prisma = asPrismaService({
      brand: { findFirst: async () => null },
      credential: {
        findFirst: async ({
          where,
        }: {
          where: { brandId: { notIn: string[] }; id: { in: string[] } };
        }) =>
          where.id.in.includes(OTHER_ACCOUNT) &&
          !where.brandId.notIn.includes(BRAND_3)
            ? { id: OTHER_ACCOUNT }
            : null,
      },
      ingredient: {
        findFirst: async ({
          where,
        }: {
          where: { id: { in: string[] }; NOT?: unknown };
        }) =>
          where.id.in.includes(OTHER_PICTURE) ||
          (where.id.in.includes(SHARED_PICTURE) && !where.NOT)
            ? { id: SHARED_PICTURE }
            : null,
      },
      member: {
        findFirst: async () => ({
          brands: membership.brandIds.map((id) => ({ id })),
          role: { key: membership.role },
        }),
      },
      organization: {
        findFirst: async () => ({
          apiKeys: [
            { metadata: { allowedBrandIds: apiKey.brandIds }, scopes: [] },
          ],
          id: 'org-1',
        }),
      },
      post: { findFirst: async () => null },
    });
    const module = await Test.createTestingModule({
      controllers: [RowsController],
      providers: [
        BrandAccessService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: CacheService,
          useValue: {
            get: async (key: string) => store.get(key) ?? null,
            readTagEpochs: async () => [],
            set: async (key: string, value: unknown) => {
              store.set(key, value);
              return true;
            },
          },
        },
        { provide: APP_GUARD, useClass: HeaderAuthGuard },
        { provide: APP_GUARD, useClass: AssignedBrandsGuard },
        { provide: APP_INTERCEPTOR, useClass: BrandLimitInterceptor },
        { provide: APP_INTERCEPTOR, useClass: RedisCacheInterceptor },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    runtime.cloud = true;
    apiKey.brandIds = undefined;
    store.clear();
  });

  const read = () => request(app.getHttpServer()).get('/analytics');
  const publish = (brandId: string) =>
    request(app.getHttpServer()).post('/publish').send({ brandId });

  describe.each([
    MemberRole.CREATOR,
    MemberRole.ANALYTICS,
    MemberRole.USER,
    MemberRole.SUPPORT,
  ])('%s', (role) => {
    beforeEach(() => {
      membership.role = role;
    });

    it.each([
      ['one brand', [BRAND_1]],
      ['several brands', [BRAND_1, BRAND_2]],
    ])('hosted: is held to %s', async (_label, brandIds) => {
      membership.brandIds = brandIds;

      const response = await read().expect(200);

      expect(response.body).toEqual({
        contextBrandId: brandIds[0],
        defaultBrandId: brandIds[0],
        rows: brandIds,
      });
      await publish(BRAND_1).expect(201);
      await publish(BRAND_3).expect(404);
      await request(app.getHttpServer())
        .get(`/analytics?brandId=${BRAND_3}`)
        .expect(404);
      // Closed to brand-limited keys; a member gets their own brands' share.
      const costs = await request(app.getHttpServer())
        .get('/costs')
        .expect(200);
      expect(costs.body.rows).toEqual(brandIds);
    });

    it('hosted: is held to assigned brands on content', async () => {
      membership.brandIds = [BRAND_1];

      const response = await request(app.getHttpServer())
        .get('/library')
        .expect(200);

      expect(response.body.rows).toEqual([BRAND_1]);
    });

    it('hosted: has no brand without an assignment', async () => {
      membership.brandIds = [];

      await read().expect(403);
      const library = await request(app.getHttpServer())
        .get('/library')
        .expect(403);
      expect(library.body.message).toBe(
        'No brand is assigned to you. Ask an owner or admin for access.',
      );
      await publish(BRAND_1).expect(403);
      await request(app.getHttpServer()).get('/account').expect(200);
    });

    it.each([
      ['one brand', [BRAND_1]],
      ['several brands', [BRAND_1, BRAND_2]],
      ['no brand', []],
    ])('self-hosted: is unchanged with %s', async (_label, brandIds) => {
      runtime.cloud = false;
      membership.brandIds = brandIds;

      const response = await read().expect(200);

      expect(response.body).toEqual({
        contextBrandId: BRAND_3,
        defaultBrandId: BRAND_3,
        rows: ALL_BRANDS,
      });
      await publish(BRAND_3).expect(201);
    });
  });

  it.each([MemberRole.OWNER, MemberRole.ADMIN])(
    'leaves an %s without assignments unchanged',
    async (role) => {
      membership.role = role;
      membership.brandIds = [];

      const response = await read().expect(200);

      expect(response.body.rows).toEqual(ALL_BRANDS);
      await publish(BRAND_3).expect(201);
      const costs = await request(app.getHttpServer())
        .get('/costs')
        .expect(200);
      expect(costs.body.rows).toEqual(ALL_BRANDS);
    },
  );

  it('applies a lower role to the next request, past the cache', async () => {
    membership.role = MemberRole.ADMIN;
    membership.brandIds = [BRAND_1];
    expect((await read().expect(200)).body.rows).toEqual(ALL_BRANDS);

    membership.role = MemberRole.CREATOR;

    expect((await read().expect(200)).body.rows).toEqual([BRAND_1]);
    await publish(BRAND_3).expect(404);
  });

  it('neither reads nor writes the shared cache for a limited member', async () => {
    membership.role = MemberRole.ANALYTICS;
    membership.brandIds = [BRAND_2];

    await read().expect(200);

    expect(store.size).toBe(0);
  });

  it('leaves a platform administrator unchanged', async () => {
    membership.role = MemberRole.USER;
    membership.brandIds = [];

    const response = await read().set('x-super-admin', 'true').expect(200);

    expect(response.body.rows).toEqual(ALL_BRANDS);
  });

  it("refuses a request that names another brand's social account", async () => {
    membership.role = MemberRole.CREATOR;
    const make = () =>
      request(app.getHttpServer())
        .post('/library')
        .send({ credentialId: OTHER_ACCOUNT });

    membership.brandIds = [BRAND_1];
    await make().expect(404);
    membership.brandIds = [BRAND_1, BRAND_3];
    await make().expect(201);
    membership.role = MemberRole.OWNER;
    membership.brandIds = [];
    await make().expect(201);
  });

  describe('a picture of a shared character in a request', () => {
    const make = () =>
      request(app.getHttpServer())
        .post('/library')
        .send({ references: [SHARED_PICTURE] });

    beforeEach(() => {
      membership.role = MemberRole.CREATOR;
      membership.brandIds = [BRAND_1];
    });

    it('is something a member can make things from, not open or change', async () => {
      expect((await make().expect(201)).body).toEqual({
        limit: [BRAND_1],
        sharedCharactersIn: 'org-1',
      });
      await request(app.getHttpServer())
        .get(`/library?id=${SHARED_PICTURE}`)
        .expect(404);
    });

    it('may go into a saved record, not be the record that is changed', async () => {
      const references = [SHARED_PICTURE];
      const http = request(app.getHttpServer());

      await http
        .patch(`/library/${OWN_RECORD}`)
        .send({ references })
        .expect(200);
      await http.patch(`/library/${SHARED_PICTURE}`).send({}).expect(404);
      await http
        .patch(`/library/${OWN_RECORD}?id=${SHARED_PICTURE}`)
        .send({})
        .expect(404);
      for (const targets of [
        { ids: references },
        { id: SHARED_PICTURE },
        [{ id: SHARED_PICTURE }],
      ]) {
        await http.patch(`/library/${OWN_RECORD}`).send(targets).expect(404);
      }
      await http.delete('/library').send({ references }).expect(404);
      await http
        .patch(`/library/${OWN_RECORD}`)
        .send({ references: [OTHER_PICTURE] })
        .expect(404);
    });

    it('is the same for a brand-limited API key, within its member', async () => {
      for (const brandIds of [[BRAND_1], [BRAND_1, BRAND_2]]) {
        apiKey.brandIds = brandIds;

        expect((await make().expect(201)).body).toEqual({
          limit: [BRAND_1],
          sharedCharactersIn: 'org-1',
        });
        await request(app.getHttpServer())
          .get(`/library?id=${SHARED_PICTURE}`)
          .expect(404);
      }
    });
  });

  describe('a brand-limited API key on content', () => {
    const library = () => request(app.getHttpServer()).get('/library');

    beforeEach(() => {
      membership.role = MemberRole.CREATOR;
    });

    it('is refused when its member has no brand', async () => {
      membership.brandIds = [];
      apiKey.brandIds = [BRAND_2];

      await library().expect(403);
    });

    it('sees only the brands its member has too', async () => {
      membership.brandIds = [BRAND_1];
      apiKey.brandIds = [BRAND_1, BRAND_2];

      const response = await library().expect(200);

      expect(response.body.rows).toEqual([BRAND_1]);
      await library().query({ brandId: BRAND_2 }).expect(404);
    });

    it('is refused when its member has none of its brands', async () => {
      membership.brandIds = [BRAND_1];
      apiKey.brandIds = [BRAND_2];

      await library().expect(403);
    });

    it('keeps its own limit for an owner', async () => {
      membership.role = MemberRole.OWNER;
      membership.brandIds = [];
      apiKey.brandIds = [BRAND_2];

      const response = await library().expect(200);

      expect(response.body.rows).toEqual([BRAND_2]);
    });
  });

  it.each(['account', 'public'])(
    'leaves the %s route open to a member of some brands or none',
    async (route) => {
      membership.role = MemberRole.CREATOR;
      for (const brandIds of [[BRAND_1], []]) {
        membership.brandIds = brandIds;

        const response = await request(app.getHttpServer())
          .get(`/${route}`)
          .expect(200);

        expect(response.body.rows).toEqual(ALL_BRANDS);
      }
    },
  );
});
