import { AuthWhoamiController } from '@api/auth/controllers/auth-whoami.controller';
import type { ApiKeyDocument } from '@api/collections/api-keys/schemas/api-key.schema';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { BetterAuthIdentityCacheService } from '@api/common/services/better-auth-identity-cache.service';
import { MembershipAccessCacheService } from '@api/common/services/membership-access-cache.service';
import { RequestContextCacheService } from '@api/common/services/request-context-cache.service';
import { UserAccessCacheService } from '@api/common/services/user-access-cache.service';
import { ApiKeyAuthGuard } from '@api/helpers/guards/api-key/api-key.guard';
import {
  keyWithScopes,
  routeContext,
} from '@api/helpers/guards/api-key/api-key-route-scope.fixture';
import {
  AGENT_SIGNUP_API_KEY_KIND,
  OPERATOR_API_KEY_KIND,
} from '@genfeedai/contracts/constants';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { RedisService } from '@libs/redis/redis.service';
import { UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

type Member = {
  isActive: boolean;
  isDeleted: boolean;
  organizationId: string;
  userId: string;
};

type OrganizationWhere = {
  id: string;
  members: {
    some: { isActive: boolean; isDeleted: boolean; userId: string };
  };
};

class FakePublisher {
  readonly store = new Map<string, string>();

  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async setex(key: string, _ttl: number, value: string): Promise<void> {
    this.store.set(key, value);
  }

  multi() {
    const steps: Array<() => void> = [];
    const chain = {
      exec: async () => {
        for (const step of steps) {
          step();
        }
        return [];
      },
      expire: () => chain,
      incr: (key: string) => {
        steps.push(() =>
          this.store.set(key, String(Number(this.store.get(key) ?? '0') + 1)),
        );
        return chain;
      },
      unlink: () => chain,
    };
    return chain;
  }
}

function buildHarness(apiKey: ApiKeyDocument) {
  const member: Member = {
    isActive: true,
    isDeleted: false,
    organizationId: apiKey.organizationId,
    userId: apiKey.userId,
  };
  const publisher = new FakePublisher();
  const redisService = {
    getPublisher: () => publisher,
  } as unknown as RedisService;
  const logger = createMockLogger();
  const membershipCache = new MembershipAccessCacheService(
    redisService,
    logger,
  );

  const apiKeysService = Object.assign(
    Object.create(ApiKeysService.prototype) as ApiKeysService,
    {
      checkRateLimit: async () => ({
        allowed: true,
        limit: 60,
        retryAfterSeconds: 0,
      }),
      findByKey: async () => apiKey,
      membershipAccessCacheService: membershipCache,
      prisma: {
        organization: {
          findFirst: async ({ where }: { where: OrganizationWhere }) => {
            const wanted = where.members.some;
            const isMatch =
              member.organizationId === where.id &&
              member.userId === wanted.userId &&
              member.isActive === wanted.isActive &&
              member.isDeleted === wanted.isDeleted;
            return isMatch ? { id: where.id } : null;
          },
        },
      },
      resolveAnyBrandId: async () => 'brand-1',
      resolveValidDefaultBrandId: async () => undefined,
      updateLastUsed: async () => undefined,
    },
  );

  const invalidateNothing = { invalidateForUser: async () => undefined };
  const userAccessCache = new UserAccessCacheService(
    invalidateNothing as unknown as RequestContextCacheService,
    invalidateNothing as unknown as AccessBootstrapCacheService,
    invalidateNothing as unknown as BetterAuthIdentityCacheService,
    membershipCache,
  );

  return {
    guard: new ApiKeyAuthGuard(apiKeysService, new Reflector()),
    member,
    userAccessCache,
  };
}

// Open to ordinary, operator and unclaimed-agent keys alike.
function whoami() {
  return routeContext(
    AuthWhoamiController,
    AuthWhoamiController.prototype.whoami,
    'GET',
  );
}

function keyOfKind(kind?: string): ApiKeyDocument {
  return {
    ...keyWithScopes(
      kind === OPERATOR_API_KEY_KIND ? ['admin'] : ['videos:read'],
    ),
    metadata: kind ? { kind } : null,
  };
}

describe('ApiKeyAuthGuard owner membership', () => {
  it.each([
    ['a deactivated member', { isActive: false }],
    ['a removed member', { isDeleted: true }],
    ['a user of another organization', { organizationId: 'org-2' }],
  ])('refuses a key whose owner is %s', async (_label, change) => {
    const { guard, member } = buildHarness(keyOfKind());
    Object.assign(member, change);

    await expect(guard.canActivate(whoami())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it.each([
    ['ordinary', undefined],
    ['desktop', 'desktop'],
    ['managed', 'managed'],
    ['operator', OPERATOR_API_KEY_KIND],
    ['agent-signup', AGENT_SIGNUP_API_KEY_KIND],
  ])(
    'accepts a %s key whose owner is an active member',
    async (_label, kind) => {
      const { guard } = buildHarness(keyOfKind(kind));

      await expect(guard.canActivate(whoami())).resolves.toBe(true);
    },
  );

  it.each([
    ['operator', OPERATOR_API_KEY_KIND],
    ['agent-signup', AGENT_SIGNUP_API_KEY_KIND],
  ])('refuses a %s key once its owner has left', async (_label, kind) => {
    const { guard, member } = buildHarness(keyOfKind(kind));
    member.isActive = false;

    await expect(guard.canActivate(whoami())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('leaves a non-API-key credential, such as an internal service key, to its own guard', async () => {
    const { guard, member } = buildHarness(keyOfKind());
    member.isActive = false;
    const context = whoami();
    context.switchToHttp().getRequest().headers.authorization =
      'Bearer internal-service-key';

    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('stops a cached member on the next call after the user access cache is invalidated', async () => {
    const { guard, member, userAccessCache } = buildHarness(keyOfKind());
    await expect(guard.canActivate(whoami())).resolves.toBe(true);
    member.isActive = false;

    await userAccessCache.invalidateAll(member.userId);

    await expect(guard.canActivate(whoami())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
