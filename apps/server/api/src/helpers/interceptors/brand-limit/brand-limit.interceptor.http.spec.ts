/**
 * HTTP-level proof that a brand-limited API key's requests carry their brands
 * and share no cached response with other callers (#14151). The real
 * interceptors run in the order the app registers them; only the guard that
 * authenticates is a stand-in.
 */

import { RedisCacheInterceptor } from '@api/cache/redis/redis-cache.interceptor';
import { Cache } from '@api/helpers/decorators/cache/cache.decorator';
import { BrandLimitInterceptor } from '@api/helpers/interceptors/brand-limit/brand-limit.interceptor';
import { CacheService } from '@api/services/cache/cache.service';
import {
  getBrandLimit,
  getFullBrandLimit,
} from '@libs/prisma/brand-limit.context';
import {
  type CanActivate,
  Controller,
  type ExecutionContext,
  Get,
  type INestApplication,
} from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';

const ALL_ROWS = ['brand-a', 'brand-b'];

/** Stands in for the API key guard: the owner, limited or not. */
class HeaderAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const brands = req.headers['x-key-brands'];
    req.user = {
      id: 'user-1',
      ...(typeof brands === 'string'
        ? { allowedBrandIds: brands.split(',') }
        : {}),
    };
    return true;
  }
}

const background: Array<readonly string[] | undefined> = [];

/** Holds each handler until `size` of them run at once, so they overlap. */
const barrier = { size: 1, waiting: [] as Array<() => void> };
const arrive = () =>
  new Promise<void>((resolve) => {
    barrier.waiting.push(resolve);
    if (barrier.waiting.length >= barrier.size) {
      for (const release of barrier.waiting.splice(0)) release();
    }
  });

/** Lets work a handler left running carry on after its response. */
const responded: { finish: () => void } = { finish: () => {} };

@Controller('rows')
class RowsController {
  @Get()
  @Cache({ ttl: 60 })
  async list() {
    await arrive();
    const limit = getBrandLimit();
    return { rows: ALL_ROWS.filter((row) => limit?.includes(row) ?? true) };
  }

  @Get('holder')
  holder() {
    return { userId: getFullBrandLimit()?.heldByUserId };
  }

  @Get('later')
  later() {
    void new Promise<void>((resolve) => {
      responded.finish = resolve;
    }).then(() => background.push(getBrandLimit()));
    return { queued: true };
  }
}

describe('brand-limited requests over HTTP', () => {
  let app: INestApplication;
  const store = new Map<string, unknown>();

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [RowsController],
      providers: [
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
    store.clear();
    background.length = 0;
    barrier.size = 1;
  });

  const list = (brands?: string) => {
    const call = request(app.getHttpServer()).get('/rows');
    return brands ? call.set('x-key-brands', brands) : call;
  };

  it('names whose brands they are', async () => {
    const { body } = await request(app.getHttpServer())
      .get('/rows/holder')
      .set('x-key-brands', 'brand-a');
    expect(body).toEqual({ userId: 'user-1' });
  });

  it('does not answer a limited key from a wider cached response', async () => {
    expect((await list()).body.rows).toEqual(ALL_ROWS);
    expect((await list('brand-a')).body.rows).toEqual(['brand-a']);
  });

  it('does not answer others from a limited key response', async () => {
    expect((await list('brand-a')).body.rows).toEqual(['brand-a']);
    expect((await list()).body.rows).toEqual(ALL_ROWS);
    expect((await list('brand-b')).body.rows).toEqual(['brand-b']);
  });

  it('keeps parallel requests apart', async () => {
    barrier.size = 3;

    const [limited, open, other] = await Promise.all([
      list('brand-a'),
      list(),
      list('brand-b'),
    ]);

    expect(limited.body.rows).toEqual(['brand-a']);
    expect(open.body.rows).toEqual(ALL_ROWS);
    expect(other.body.rows).toEqual(['brand-b']);
  });

  it('keeps the limit on work the handler does not await', async () => {
    await request(app.getHttpServer())
      .get('/rows/later')
      .set('x-key-brands', 'brand-a')
      .expect(200);
    responded.finish();

    await vi.waitFor(() => expect(background).toEqual([['brand-a']]));
  });
});
