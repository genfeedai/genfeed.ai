import { HttpException, HttpStatus } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

// Mock the guard dependencies
vi.mock('@nestjs/core', () => ({
  Reflector: vi.fn().mockImplementation(() => ({
    get: vi.fn(),
  })),
}));

vi.mock('@api/services/cache/cache.service', () => ({
  CacheService: vi.fn().mockImplementation(() => ({
    expire: vi.fn().mockResolvedValue(undefined),
    incr: vi.fn().mockResolvedValue(1),
  })),
}));

import type { RateLimitOptions } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { RateLimitGuard } from '@api/shared/guards/rate-limit/rate-limit.guard';
// Import after mocks
import { DEFAULT_AUTHENTICATED_RATE_LIMITS } from '@api/shared/guards/rate-limit/rate-limit-defaults';

function createMockContext(overrides: {
  rateLimitOptions?: RateLimitOptions | null;
  ip?: string;
  userId?: string;
  organizationId?: string;
  method?: string;
  path?: string;
  currentCount?: number;
  params?: Record<string, string>;
}) {
  const {
    rateLimitOptions,
    ip = '127.0.0.1',
    userId,
    organizationId,
    method = 'GET',
    path = '/test',
    currentCount = 1,
    params = {},
  } = overrides;

  const mockIncr = vi.fn().mockResolvedValue(currentCount);
  const mockExpire = vi.fn().mockResolvedValue(undefined);
  const mockSetHeader = vi.fn();

  const mockRequest = {
    auth: userId ? { userId: userId } : undefined,
    connection: { remoteAddress: ip },
    context: {
      ...(organizationId ? { organizationId } : {}),
      ...(userId ? { userId } : {}),
    },
    headers: {},
    ip,
    method,
    params,
    path,
    route: { path },
  };

  const mockResponse = { setHeader: mockSetHeader };

  const cacheService = {
    expire: mockExpire,
    incr: mockIncr,
  };

  const reflector = {
    get: vi.fn().mockReturnValue(rateLimitOptions ?? undefined),
  };

  const context = {
    getHandler: vi.fn().mockReturnValue(() => {}),
    switchToHttp: vi.fn().mockReturnValue({
      getRequest: () => mockRequest,
      getResponse: () => mockResponse,
    }),
  };

  const guard = new RateLimitGuard(reflector as never, cacheService as never);

  return {
    cacheService,
    context,
    guard,
    mockExpire,
    mockIncr,
    mockSetHeader,
  };
}

describe('RateLimitGuard', () => {
  it('should be defined', () => {
    const { guard } = createMockContext({ rateLimitOptions: null });
    expect(guard).toBeDefined();
  });

  it('allows request when no rate limit options are set', async () => {
    const { guard, context } = createMockContext({ rateLimitOptions: null });
    const result = await guard.canActivate(context as never);
    expect(result).toBe(true);
  });

  it('increments the cache counter for rate-limited endpoints', async () => {
    const { guard, context, mockIncr } = createMockContext({
      rateLimitOptions: { limit: 100, windowMs: 60000 },
    });
    await guard.canActivate(context as never);
    expect(mockIncr).toHaveBeenCalled();
  });

  it('sets X-RateLimit-Limit header', async () => {
    const limit = 50;
    const { guard, context, mockSetHeader } = createMockContext({
      rateLimitOptions: { limit, windowMs: 60000 },
    });
    await guard.canActivate(context as never);
    expect(mockSetHeader).toHaveBeenCalledWith('X-RateLimit-Limit', limit);
  });

  it('sets X-RateLimit-Remaining header', async () => {
    const { guard, context, mockSetHeader } = createMockContext({
      currentCount: 5,
      rateLimitOptions: { limit: 100, windowMs: 60000 },
    });
    await guard.canActivate(context as never);
    expect(mockSetHeader).toHaveBeenCalledWith('X-RateLimit-Remaining', 95);
  });

  it('sets the standard RateLimit header triplet', async () => {
    const { guard, context, mockSetHeader } = createMockContext({
      currentCount: 5,
      rateLimitOptions: { limit: 100, windowMs: 60000 },
    });

    await guard.canActivate(context as never);

    expect(mockSetHeader).toHaveBeenCalledWith('RateLimit-Limit', 100);
    expect(mockSetHeader).toHaveBeenCalledWith('RateLimit-Remaining', 95);
    expect(mockSetHeader).toHaveBeenCalledWith('RateLimit-Reset', 60);
  });

  it('sets expiry on first request (count=1)', async () => {
    const { guard, context, mockExpire } = createMockContext({
      currentCount: 1,
      rateLimitOptions: { limit: 100, windowMs: 60000 },
    });
    await guard.canActivate(context as never);
    expect(mockExpire).toHaveBeenCalledWith(expect.any(String), 60);
  });

  it('does not set expiry on subsequent requests', async () => {
    const { guard, context, mockExpire } = createMockContext({
      currentCount: 5,
      rateLimitOptions: { limit: 100, windowMs: 60000 },
    });
    await guard.canActivate(context as never);
    expect(mockExpire).not.toHaveBeenCalled();
  });

  it('throws 429 when limit is exceeded', async () => {
    const { guard, context } = createMockContext({
      currentCount: 101,
      rateLimitOptions: { limit: 100, windowMs: 60000 },
    });
    await expect(guard.canActivate(context as never)).rejects.toThrow(
      HttpException,
    );
  });

  it('thrown exception has TOO_MANY_REQUESTS status', async () => {
    const { guard, context } = createMockContext({
      currentCount: 101,
      rateLimitOptions: { limit: 100, windowMs: 60000 },
    });
    try {
      await guard.canActivate(context as never);
      expect.fail('Should have thrown');
    } catch (e) {
      expect((e as HttpException).getStatus()).toBe(
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  });

  it('uses user ID in rate limit key when scope is user', async () => {
    const { guard, context, mockIncr } = createMockContext({
      rateLimitOptions: { limit: 100, scope: 'user' },
      userId: 'user-123',
    });
    await guard.canActivate(context as never);
    const key = mockIncr.mock.calls[0][0] as string;
    expect(key).toContain('user-123');
  });

  it('uses organization ID in key when scope is organization', async () => {
    const { guard, context, mockIncr } = createMockContext({
      organizationId: 'org-123',
      rateLimitOptions: { limit: 100, scope: 'organization' },
    });
    await guard.canActivate(context as never);
    const key = mockIncr.mock.calls[0][0] as string;
    expect(key).toContain('org-123');
  });

  it('falls back to IP address when unauthenticated or scope missing', async () => {
    const { guard, context, mockIncr } = createMockContext({
      ip: '10.0.0.1',
      rateLimitOptions: { limit: 100 },
    });
    await guard.canActivate(context as never);
    const key = mockIncr.mock.calls[0][0] as string;
    expect(key).toContain('10.0.0.1');
  });

  it('keys two different webhookId route params separately under ip scope', async () => {
    // Regression coverage for #5248: `request.route.path` is the route's
    // *pattern* (e.g. `/:webhookId`), not the resolved value, so every
    // webhook behind the same route previously shared one IP-scoped
    // counter. A `webhookId` route param must now split the key, matching
    // the public workflow-webhook trigger's "keyed on webhookId + IP" rate
    // limit.
    const rateLimitOptions: RateLimitOptions = { limit: 100, scope: 'ip' };
    const a = createMockContext({
      ip: '10.0.0.1',
      params: { webhookId: 'wh_aaaa' },
      rateLimitOptions,
    });
    const b = createMockContext({
      ip: '10.0.0.1',
      params: { webhookId: 'wh_bbbb' },
      rateLimitOptions,
    });

    await a.guard.canActivate(a.context as never);
    await b.guard.canActivate(b.context as never);

    const keyA = a.mockIncr.mock.calls[0][0] as string;
    const keyB = b.mockIncr.mock.calls[0][0] as string;

    expect(keyA).toContain('wh_aaaa');
    expect(keyB).toContain('wh_bbbb');
    expect(keyA).not.toBe(keyB);
  });

  it('sets Retry-After header when limit exceeded', async () => {
    const { guard, context, mockSetHeader } = createMockContext({
      currentCount: 101,
      rateLimitOptions: { limit: 100, windowMs: 60000 },
    });
    try {
      await guard.canActivate(context as never);
    } catch {
      // expected
    }
    expect(mockSetHeader).toHaveBeenCalledWith('Retry-After', 60);
  });
});

describe('RateLimitGuard shared daily window', () => {
  function createCountingGuard(rateLimitOptions: RateLimitOptions[]) {
    const counts = new Map<string, number>();
    const cacheService = {
      expire: vi.fn().mockResolvedValue(undefined),
      incr: vi.fn(async (key: string, by: number) => {
        counts.set(key, (counts.get(key) ?? 0) + by);
        return counts.get(key) ?? 0;
      }),
    };
    const guard = new RateLimitGuard(
      { get: vi.fn().mockReturnValue(rateLimitOptions) } as never,
      cacheService as never,
    );
    const setHeader = vi.fn();
    function contextFor(ip: string) {
      return {
        getHandler: vi.fn().mockReturnValue(() => {}),
        switchToHttp: vi.fn().mockReturnValue({
          getRequest: () => ({
            connection: { remoteAddress: ip },
            headers: {},
            ip,
            method: 'POST',
            params: {},
            path: '/public/tool',
            route: { path: '/public/tool' },
          }),
          getResponse: () => ({ setHeader }),
        }),
      };
    }
    return { contextFor, counts, guard, setHeader };
  }

  const limits: RateLimitOptions[] = [
    { limit: 3, scope: 'ip', windowMs: 3_600_000 },
    {
      limit: 2,
      message: 'The free tool is at its daily limit. Try again tomorrow.',
      scope: 'global',
      windowMs: 86_400_000,
    },
  ];

  it('refuses a caller on a different IP once the shared window is spent', async () => {
    const { contextFor, guard } = createCountingGuard(limits);
    await guard.canActivate(contextFor('10.0.0.1') as never);
    await guard.canActivate(contextFor('10.0.0.2') as never);

    const refused = await guard
      .canActivate(contextFor('10.0.0.3') as never)
      .catch((error: HttpException) => error);

    expect(refused).toBeInstanceOf(HttpException);
    const exception = refused as HttpException;
    expect(exception.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(exception.getResponse()).toMatchObject({
      detail: 'The free tool is at its daily limit. Try again tomorrow.',
    });
  });

  it('does not spend the shared window on a caller its own IP window refused', async () => {
    const { contextFor, counts, guard } = createCountingGuard([
      { limit: 1, scope: 'ip', windowMs: 3_600_000 },
      { limit: 10, scope: 'global', windowMs: 86_400_000 },
    ]);
    await guard.canActivate(contextFor('10.0.0.1') as never);
    await guard
      .canActivate(contextFor('10.0.0.1') as never)
      .catch(() => undefined);

    const sharedKey = [...counts.keys()].find((key) => key.endsWith('global'));
    expect(counts.get(sharedKey ?? '')).toBe(1);
  });

  it('keeps the caller headers about the caller, not the shared window', async () => {
    const { contextFor, guard, setHeader } = createCountingGuard(limits);
    await guard.canActivate(contextFor('10.0.0.1') as never);

    expect(setHeader).toHaveBeenCalledWith('X-RateLimit-Limit', 3);
    expect(setHeader).not.toHaveBeenCalledWith('X-RateLimit-Limit', 2);
  });

  it('uses atomic incrWithExpire when available on CacheService so keys always receive a TTL', async () => {
    const atomicCalls: Array<{ by: number; key: string; ttlSeconds: number }> =
      [];
    const cacheService = {
      expire: vi.fn(),
      incr: vi.fn(),
      incrWithExpire: vi.fn(async (key: string, ttlSeconds: number, by = 1) => {
        atomicCalls.push({ by, key, ttlSeconds });
        return atomicCalls.length;
      }),
    };
    const guard = new RateLimitGuard(
      { get: vi.fn().mockReturnValue({ limit: 2, windowMs: 30_000 }) } as never,
      cacheService as never,
    );
    const ctx = {
      getHandler: vi.fn().mockReturnValue(() => {}),
      switchToHttp: vi.fn().mockReturnValue({
        getRequest: () => ({
          connection: { remoteAddress: '10.0.0.1' },
          headers: {},
          ip: '10.0.0.1',
          method: 'POST',
          params: {},
          path: '/atomic',
          route: { path: '/atomic' },
        }),
        getResponse: () => ({ setHeader: vi.fn() }),
      }),
    };

    await expect(guard.canActivate(ctx as never)).resolves.toBe(true);
    await expect(guard.canActivate(ctx as never)).resolves.toBe(true);
    await expect(guard.canActivate(ctx as never)).rejects.toThrow(
      HttpException,
    );
    expect(atomicCalls).toHaveLength(3);
    expect(atomicCalls[0].ttlSeconds).toBe(30);
    expect(cacheService.incr).not.toHaveBeenCalled();
    expect(cacheService.expire).not.toHaveBeenCalled();
  });

  describe('default limits for a route without @RateLimit', () => {
    it('counts a signed-in request against the user and organization windows', async () => {
      const { guard, context, mockIncr } = createMockContext({
        organizationId: 'org-1',
        rateLimitOptions: null,
        userId: 'user-1',
      });

      await guard.canActivate(context as never);

      const keys = mockIncr.mock.calls.map(([key]) => key as string);
      expect(keys).toHaveLength(2);
      expect(keys[0]).toContain(':user:user-1');
      expect(keys[1]).toContain(':org:org-1');
    });

    it('answers 429 once the per-user default is exceeded', async () => {
      const { guard, context } = createMockContext({
        currentCount: (DEFAULT_AUTHENTICATED_RATE_LIMITS.at(0)?.limit ?? 0) + 1,
        organizationId: 'org-1',
        rateLimitOptions: null,
        userId: 'user-1',
      });

      await expect(guard.canActivate(context as never)).rejects.toMatchObject({
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
    });

    it('does not count a request that is not signed in', async () => {
      const { guard, context, mockIncr } = createMockContext({
        rateLimitOptions: null,
      });

      await expect(guard.canActivate(context as never)).resolves.toBe(true);
      expect(mockIncr).not.toHaveBeenCalled();
    });

    it('lets the request through when the cache is unavailable', async () => {
      const { guard, context, mockIncr } = createMockContext({
        organizationId: 'org-1',
        rateLimitOptions: null,
        userId: 'user-1',
      });
      mockIncr.mockRejectedValue(new Error('redis down'));

      await expect(guard.canActivate(context as never)).resolves.toBe(true);
    });

    it('does not apply the defaults on top of a route limit', async () => {
      const { guard, context, mockIncr } = createMockContext({
        organizationId: 'org-1',
        rateLimitOptions: { limit: 5, scope: 'user', windowMs: 60000 },
        userId: 'user-1',
      });

      await guard.canActivate(context as never);

      expect(mockIncr).toHaveBeenCalledTimes(1);
    });
  });

  describe('a route the website reads from its server', () => {
    const SECRET = 'shared-secret';

    // One website address, one counter per key, one read allowed per window.
    function createReader(countsWebsiteVisitor = true) {
      const counts = new Map<string, number>();
      const guard = new RateLimitGuard(
        {
          get: () => ({ countsWebsiteVisitor, limit: 1, scope: 'ip' }),
        } as never,
        {
          incrWithExpire: async (key: string) => {
            counts.set(key, (counts.get(key) ?? 0) + 1);
            return counts.get(key);
          },
        } as never,
        { get: () => SECRET } as never,
      );
      return (visitor: string, token = SECRET) =>
        guard.canActivate({
          getHandler: () => () => {},
          switchToHttp: () => ({
            getRequest: () => ({
              headers: {
                'x-genfeed-visitor-ip': visitor,
                'x-genfeed-website-token': token,
              },
              ip: '198.51.100.1',
              method: 'GET',
              path: '/previews',
            }),
            getResponse: () => ({ setHeader: () => {} }),
          }),
        } as never);
    }

    it('counts each reader the website names on their own', async () => {
      const read = createReader();

      await expect(read('203.0.113.1')).resolves.toBe(true);
      await expect(read('203.0.113.2')).resolves.toBe(true);
      await expect(read('203.0.113.1')).rejects.toMatchObject({
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
    });

    it.each([
      ['a caller without the secret', 'guess', '203.0.113.2'],
      ['a value that is no address', SECRET, 'anything'],
    ])('counts the calling address for %s', async (_name, token, visitor) => {
      const read = createReader();

      await expect(read('unnamed', token)).resolves.toBe(true);
      await expect(read(visitor, token)).rejects.toMatchObject({
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
    });

    it('ignores a named reader on every other route', async () => {
      const read = createReader(false);

      await expect(read('203.0.113.1')).resolves.toBe(true);
      await expect(read('203.0.113.2')).rejects.toMatchObject({
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
    });
  });
});
