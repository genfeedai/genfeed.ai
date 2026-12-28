import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { RolesService } from '@api/collections/roles/services/roles.service';
import { SettingsService } from '@api/collections/settings/services/settings.service';
import { UserSetupService } from '@api/collections/users/services/user-setup.service';
import { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import type { UserAccessCacheService } from '@api/common/services/user-access-cache.service';
import { CacheService } from '@api/services/cache/cache.service';
import { RELEASE_OWNED_CLAIM_SCRIPT } from '@api/services/cache/cache-claim-scripts';
import type { CacheClientService } from '@api/services/cache/cache-client.service';
import type { CacheTagsService } from '@api/services/cache/cache-tags.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { MemberRole } from '@genfeedai/contracts';
import type { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { RedisService } from '@libs/redis/redis.service';
import type { ModuleRef } from '@nestjs/core';

const unused = <Service>(): Service => ({}) as unknown as Service;

/** Every table a sign-up writes to. */
const TABLES = [
  'billingAccount',
  'billingAccountMember',
  'billingAccountOrganization',
  'brand',
  'creditBalance',
  'member',
  'organization',
  'organizationSetting',
  'setting',
] as const;

/**
 * A user signing up. The organization, its settings, the brand, the member,
 * the billing account and the wallet come from the real services on in-memory
 * tables; Redis is a fake that keeps the setup claims.
 */
export function createUserSetupWorld({
  roles = [MemberRole.ADMIN, MemberRole.OWNER],
}: {
  roles?: MemberRole[];
} = {}) {
  const tables = createInMemoryTables({
    defaults: {
      member: { isActive: true },
      organization: { billingAccountId: null, isProactiveOnboarding: false },
    },
    relations: {
      billingAccountMember: {
        billingAccount: {
          from: 'billingAccountId',
          table: 'billingAccount',
          to: 'id',
        },
      },
      member: { role: { from: 'roleId', table: 'role', to: 'id' } },
      organization: {
        warmupAccounts: {
          from: 'id',
          isMany: true,
          table: 'warmupAccount',
          to: 'organizationId',
        },
      },
    },
    unique: {
      brand: { columns: ['slug'], index: 'brands_slug_key' },
      organization: { columns: ['slug'], index: 'organizations_slug_key' },
      organizationSetting: ['organizationId'],
      role: ['key'],
      setting: ['userId'],
    },
  });
  const world = {
    isRedisUp: true,
    /** Runs before each query, as `brand.create`; throw to make it fail. */
    onQuery: (_statement: string, _args: Row): void => {},
  };
  const prisma = createInMemoryPrisma(tables, {
    methods: {
      // The cloud seat check takes a lock, then reads the seat settings.
      $queryRaw: async (sql: TemplateStringsArray, organizationId: string) =>
        sql.join('').includes('FROM "organization_settings"')
          ? tables
              .table('organizationSetting')
              .filter((row) => row.organizationId === organizationId)
          : [],
      isCloudTenantGuard: true,
    },
    onQuery: (statement, args) => world.onQuery(statement, args),
  }) as PrismaService;

  /** Who holds the setup claim of which user, and for how many seconds. */
  const claims = new Map<string, { seconds: number; token: string }>();
  const client = {
    get instance() {
      return {
        eval: async (
          script: string,
          _keys: number,
          key: string,
          token: string,
        ) => {
          if (script !== RELEASE_OWNED_CLAIM_SCRIPT)
            throw new Error('Unknown script');
          return claims.get(key)?.token === token && claims.delete(key) ? 1 : 0;
        },
        set: async (
          key: string,
          token: string,
          _expiry: string,
          seconds: number,
        ) => {
          if (claims.has(key)) return null;
          claims.set(key, { seconds, token });
          return 'OK';
        },
        unlink: async () => 0,
      };
    },
    get isReady() {
      return world.isRedisUp;
    },
  } as unknown as CacheClientService;
  const tags = {
    invalidateByTags: async () => 0,
  } as unknown as CacheTagsService;

  /** The errors and warnings in the log with their details, oldest first. */
  const problems: unknown[][] = [];
  const logger = createMockLogger({
    error: (...line: unknown[]) => problems.push(line),
    warn: (...line: unknown[]) => problems.push(line),
  });
  const accessCache = new AccessBootstrapCacheService(
    { getPublisher: () => null } as unknown as RedisService,
    logger,
  );
  /** The users whose cached access was dropped, oldest first. */
  const droppedAccess: string[] = [];
  const cache = new CacheService(client, tags, logger);

  const service = new UserSetupService(
    new OrganizationsService(prisma, logger),
    new OrganizationSettingsService(
      prisma,
      logger,
      unused<ModuleRef>(),
      // Outside development a new organization starts with every model on.
      { get: () => 'production' } as unknown as ConfigService,
    ),
    new BrandsService(
      prisma,
      logger,
      cache,
      new CacheInvalidationService(client, tags, logger),
      accessCache,
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
      unused<BrandAccessService>(),
    ),
    new MembersService(prisma, logger, {
      invalidateAll: async (userId: string) => {
        droppedAccess.push(userId);
      },
    } as unknown as UserAccessCacheService),
    new RolesService(prisma, logger),
    new SettingsService(prisma, logger),
    new BillingAccountsService(prisma, logger),
    new CreditBalanceService(prisma, logger),
    cache,
    logger,
  );

  for (const key of roles) tables.insert('role', { id: `role-${key}`, key });

  return {
    claims,
    /** How many rows each table of a sign-up holds. */
    counts: () =>
      Object.fromEntries(
        TABLES.map((name) => [name, tables.table(name).length]),
      ),
    droppedAccess,
    /** The messages of the errors and warnings in the log, oldest first. */
    messages: () => problems.map(([message]) => message),
    problems,
    /** The rows of a table, oldest first. */
    rows: (name: string): readonly Row[] => tables.table(name),
    seed: tables.insert,
    service,
    /** Everything a sign-up has stored so far. */
    snapshot: () =>
      structuredClone(
        Object.fromEntries(TABLES.map((name) => [name, tables.table(name)])),
      ),
    world,
  };
}

export type UserSetupWorld = ReturnType<typeof createUserSetupWorld>;
