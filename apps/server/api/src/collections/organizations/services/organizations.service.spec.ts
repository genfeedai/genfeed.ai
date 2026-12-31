import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import {
  type AccessBootstrapCachePayload,
  AccessBootstrapCacheService,
} from '@api/common/services/access-bootstrap-cache.service';
import { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { OrganizationCategory } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import {
  getTenantContext,
  runWithTenantContext,
} from '@libs/prisma/tenant-context';
import type { RedisService } from '@libs/redis/redis.service';
import { BadRequestException } from '@nestjs/common';

vi.unmock('@genfeedai/prisma');

type RawSql = TemplateStringsArray | { sql: string; values: unknown[] };

const bootstrap = { brands: [] } as unknown as AccessBootstrapCachePayload;

function createRedis() {
  const values = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  return {
    expire: async () => 1,
    get: async (key: string) => values.get(key) ?? null,
    sadd: async (key: string, member: string) => {
      sets.set(key, (sets.get(key) ?? new Set()).add(member));
      return 1;
    },
    setex: async (key: string, _ttl: number, value: string) => {
      values.set(key, value);
      return 'OK';
    },
    smembers: async (key: string) => [...(sets.get(key) ?? [])],
    unlink: async (keys: string | string[]) => {
      for (const key of [keys].flat()) {
        values.delete(key);
        sets.delete(key);
      }
      return 1;
    },
  };
}

function createWorld() {
  const tables = createInMemoryTables({
    relations: {
      organization: {
        settings: {
          from: 'id',
          table: 'organizationSetting',
          to: 'organizationId',
        },
      },
    },
    unique: {
      organization: { columns: ['slug'], index: 'organizations_slug_key' },
    },
  });
  const world = {
    /** Runs before each query, as `organization.create`. */
    onQuery: (_statement: string, _args: Row): void => {},
  };
  /** The row locks taken, in order. */
  const locks: string[] = [];
  const prisma = createInMemoryPrisma(tables, {
    methods: {
      $queryRaw: async (query: RawSql, ...bound: unknown[]) => {
        const sql = 'sql' in query ? query.sql : query.join('?');
        const values = 'sql' in query ? query.values : bound;
        locks.push(sql);
        if (sql.includes('content_learning_accounts'))
          return tables
            .table('contentLearningAccount')
            .filter((row) => row.id === values[0] && !row.isDeleted);
        if (sql.includes('"organizations"'))
          return tables
            .table('organization')
            .filter(
              (row) => row.id === values[0] && row.isDeleted === values[1],
            );
        return [];
      },
    },
    onQuery: (statement, args) => world.onQuery(statement, args),
  }) as PrismaService;
  const logger = createMockLogger();
  const redis = createRedis();
  const accessCache = new AccessBootstrapCacheService(
    { getPublisher: () => redis } as unknown as RedisService,
    logger,
  );
  const service = new OrganizationsService(
    prisma,
    logger,
    new CacheInvalidationService(
      { isReady: false } as never,
      { invalidateByTags: async () => 0 } as never,
      logger,
    ),
    accessCache,
  );
  const rows = (name: string): readonly Row[] => tables.table(name);
  return {
    accessCache,
    locks,
    organization: (id: string) =>
      rows('organization').find((row) => row.id === id) as Row,
    rows,
    seed: tables.insert,
    service,
    world,
  };
}

describe('OrganizationsService', () => {
  let t: ReturnType<typeof createWorld>;

  beforeEach(() => {
    t = createWorld();
    t.seed('organization', {
      accountType: 'CREATOR',
      id: 'org_1',
      label: 'Acme',
      prefix: null,
      slug: 'acme',
    });
    t.seed('organization', {
      id: 'org_2',
      label: 'Other',
      prefix: 'OTH',
      slug: 'taken',
    });
  });

  it('does not load the webhook secret with an organization', async () => {
    t.seed('organizationSetting', {
      organizationId: 'org_1',
      webhookEndpoint: 'https://hooks.test/a',
      webhookSecret: 'signing-secret',
    });

    const found = (await t.service.findOne({ id: 'org_1' })) as unknown as {
      settings: Row;
    };

    expect(found.settings.webhookEndpoint).toBe('https://hooks.test/a');
    expect(found.settings).not.toHaveProperty('webhookSecret');
  });

  it('stores the database form of the category on create and on change', async () => {
    const created = await t.service.create({
      category: OrganizationCategory.BUSINESS,
      label: 'Default Organization',
      userId: 'user_1',
    } as unknown as Parameters<OrganizationsService['create']>[0]);
    await t.service.patch('org_1', {
      accountType: OrganizationCategory.AGENCY,
      category: OrganizationCategory.AGENCY,
    });

    expect(t.organization(created.id)).toMatchObject({
      category: 'BUSINESS',
      slug: 'default-organization',
    });
    expect(t.organization('org_1')).toMatchObject({
      accountType: 'AGENCY',
      category: 'AGENCY',
    });
  });

  it('rejects a category the database does not know', async () => {
    expect(() =>
      t.service.create({
        category: 'nonsense',
        label: 'Studio',
        userId: 'user_1',
      } as unknown as Parameters<OrganizationsService['create']>[0]),
    ).toThrow('Unknown OrganizationCategory');
    await expect(
      t.service.patch('org_1', {
        accountType: 'nonsense' as OrganizationCategory,
      }),
    ).rejects.toThrow('Unknown OrganizationCategory');
  });

  it('takes the next slug when another sign-up claims it first', async () => {
    t.world.onQuery = (statement) => {
      if (statement !== 'organization.create') return;
      t.world.onQuery = () => {};
      t.seed('organization', { slug: 'studio' });
    };

    const created = await t.service.create({
      label: 'Studio',
      userId: 'user_1',
    } as unknown as Parameters<OrganizationsService['create']>[0]);

    expect(t.organization(created.id).slug).not.toBe('studio');
    expect(t.organization(created.id).slug).toContain('studio');
  });

  describe('identity changes and the cached bootstrap', () => {
    beforeEach(async () => {
      await t.accessCache.set('user_1', 'org_1', bootstrap);
      await t.accessCache.set('user_2', 'org_2', bootstrap);
    });

    it.each([
      { label: 'Renamed' },
      { slug: 'new-handle' },
      { accountType: OrganizationCategory.BUSINESS },
    ])('drops only the changed organization after saving %o', async (patch) => {
      await t.service.patch('org_1', patch);

      await expect(t.accessCache.get('user_1', 'org_1')).resolves.toBeNull();
      await expect(t.accessCache.get('user_2', 'org_2')).resolves.toEqual(
        bootstrap,
      );
    });

    it('keeps the cache after a change that is rejected', async () => {
      await expect(
        t.service.patch('org_1', { label: 'Renamed', slug: 'taken' }),
      ).rejects.toThrow('Slug "taken" is already taken');

      expect(t.organization('org_1')).toMatchObject({
        label: 'Acme',
        slug: 'acme',
      });
      await expect(t.accessCache.get('user_1', 'org_1')).resolves.toEqual(
        bootstrap,
      );
    });
  });

  describe('slug changes', () => {
    it.each(['acme', 'fresh'])(
      'saves %s, the current slug or a free one',
      async (slug) => {
        await t.service.patch('org_1', { slug });

        expect(t.organization('org_1').slug).toBe(slug);
      },
    );

    it('rejects a slug another organization holds', async () => {
      await expect(t.service.patch('org_1', { slug: 'taken' })).rejects.toThrow(
        BadRequestException,
      );
      expect(t.organization('org_1').slug).toBe('acme');
    });
  });

  describe('the prefix', () => {
    it('is stored uppercased when unused', async () => {
      await t.service.patch('org_1', { prefix: 'gen' });

      expect(t.organization('org_1').prefix).toBe('GEN');
    });

    it('cannot be changed once set', async () => {
      await expect(t.service.patch('org_2', { prefix: 'NEW' })).rejects.toThrow(
        'Organization already has prefix "OTH". Prefix is immutable once set.',
      );
      expect(t.organization('org_2').prefix).toBe('OTH');
    });

    it('cannot be one another organization holds', async () => {
      await expect(t.service.patch('org_1', { prefix: 'oth' })).rejects.toThrow(
        'Prefix "OTH" is already taken',
      );
      expect(t.organization('org_1').prefix).toBeNull();
    });

    it('is refused for an organization that does not exist', async () => {
      await expect(
        t.service.patch('org_missing', { prefix: 'GEN' }),
      ).rejects.toThrow('Organization not found');
    });
  });

  describe('generateUniqueSlug', () => {
    const occupy = (...slugs: string[]) => {
      for (const slug of slugs) t.seed('organization', { id: slug, slug });
    };

    it('returns the base slug when unused', async () => {
      await expect(t.service.generateUniqueSlug('Genfeed.ai')).resolves.toBe(
        'genfeed-ai',
      );
    });

    it('counts up past every collision', async () => {
      occupy('genfeed-ai', 'genfeed-ai-2');

      await expect(t.service.generateUniqueSlug('Genfeed.ai')).resolves.toBe(
        'genfeed-ai-3',
      );
    });

    it('does not collide with the organization being renamed', async () => {
      occupy('genfeed-ai');

      await expect(
        t.service.generateUniqueSlug('Genfeed.ai', 'genfeed-ai'),
      ).resolves.toBe('genfeed-ai');
      await expect(
        t.service.generateUniqueSlug('Genfeed.ai', 'org_1'),
      ).resolves.toBe('genfeed-ai-2');
    });

    it('keeps the slug of a deleted organization reserved', async () => {
      t.seed('organization', { isDeleted: true, slug: 'genfeed-ai' });

      await expect(t.service.generateUniqueSlug('Genfeed.ai')).resolves.toBe(
        'genfeed-ai-2',
      );
    });

    it('rejects a label too short for a slug', async () => {
      await expect(t.service.generateUniqueSlug('!!')).rejects.toThrow(
        'Label too short to generate a valid slug',
      );
    });

    it.each([
      'turbo',
      'clipper',
      'editor',
      'motion',
      'playground',
      'storyboard',
      'agent',
    ])('never hands out the app route name "%s"', async (name) => {
      await expect(t.service.generateUniqueSlug(name)).resolves.toBe(
        `${name}-2`,
      );
    });
  });

  describe('app route names as an explicit slug', () => {
    it.each([
      'turbo',
      'Clipper',
      'editor',
      'motion',
      'playground',
      'storyboard',
    ])('rejects "%s" on create', async (slug) => {
      await expect(
        t.service.create({
          label: 'Acme',
          slug,
          userId: 'user_1',
        } as unknown as Parameters<OrganizationsService['create']>[0]),
      ).rejects.toThrow(BadRequestException);
      expect(t.rows('organization')).toHaveLength(2);
    });

    it('rejects a reserved slug on change', async () => {
      await expect(t.service.patch('org_1', { slug: 'turbo' })).rejects.toThrow(
        'Slug "turbo" is reserved',
      );
      expect(t.organization('org_1').slug).toBe('acme');
    });
  });

  describe('becoming an expert organization', () => {
    let tenants: unknown[];

    beforeEach(() => {
      t.seed('brand', {
        agentConfig: { voice: { tone: 'Direct' } },
        id: 'manual',
        organizationId: 'org_1',
      });
      t.seed('brand', {
        agentConfig: { autoPublish: { enabled: true } },
        id: 'auto',
        organizationId: 'org_1',
      });
      t.seed('brand', {
        agentConfig: {},
        id: 'foreign',
        organizationId: 'org_2',
      });
      tenants = [];
      t.world.onQuery = (statement) => {
        if (statement.startsWith('brand.'))
          tenants.push(getTenantContext()?.organizationId);
      };
    });

    const configs = () => t.rows('brand').map((brand) => brand.agentConfig);

    it('turns publish approval on for its brands, unless auto-publish is on', async () => {
      await t.service.patch('org_1', { accountType: 'EXPERT' } as never);

      expect(configs()).toEqual([
        {
          autoPublish: { enabled: false, isApprovalRequired: true },
          voice: { tone: 'Direct' },
        },
        { autoPublish: { enabled: true } },
        {},
      ]);
    });

    it('writes the brands under the patched organization, not the request tenant', async () => {
      await runWithTenantContext({ organizationId: 'org_admin' }, () =>
        t.service.patch('org_1', { accountType: 'EXPERT' } as never),
      );

      expect(new Set(tenants)).toEqual(new Set(['org_1']));
    });

    it.each([{ accountType: 'CREATOR' }, { label: 'Renamed' }])(
      'leaves brands alone when saving %o',
      async (patch) => {
        const before = structuredClone(configs());

        await t.service.patch('org_1', patch as never);

        expect(configs()).toEqual(before);
      },
    );
  });

  describe('deleting an organization that fed content learning', () => {
    beforeEach(() => {
      t.seed('contentLearningAccount', {
        brandId: 'brand',
        credentialId: 'credential',
        evidenceRevision: 0,
        id: 'account',
        organizationId: 'org_1',
      });
      t.seed('contentLearningAccount', {
        brandId: 'brand-2',
        credentialId: 'credential-2',
        evidenceRevision: 0,
        id: 'foreign-account',
        organizationId: 'org_2',
      });
      for (const organizationId of ['org_1', 'org_2'])
        t.seed('contentLearningDependency', {
          derivedId: `derived-${organizationId}`,
          derivedKind: 'account',
          derivedOrganizationId: organizationId,
          sourceId: 'org_1',
          sourceKind: 'organization',
          sourceOrganizationId: organizationId,
          valid: true,
        });
    });

    const revisions = () =>
      t.rows('contentLearningAccount').map((row) => row.evidenceRevision);
    const validity = () =>
      t.rows('contentLearningDependency').map((row) => row.valid);

    it('takes the fence, the accounts and the organization in that order', async () => {
      await t.service.patch('org_1', { isDeleted: true });

      expect(t.locks[0]).toContain('pg_advisory_xact_lock');
      expect(t.locks[1]).toContain('content_learning_accounts');
      expect(t.locks[2]).toContain('"organizations"');
    });

    it('withdraws only its own evidence, and only once', async () => {
      await t.service.patch('org_1', { isDeleted: true });
      await t.service.patch('org_1', { isDeleted: true });

      expect(t.organization('org_1').isDeleted).toBe(true);
      expect(revisions()).toEqual([1, 0]);
      expect(validity()).toEqual([false, true]);
    });

    it('dates the YouTube data of its channels only', async () => {
      for (const organizationId of ['org_1', 'org_2'])
        t.seed('credential', {
          dataDeletionDueAt: null,
          id: `channel-${organizationId}`,
          organizationId,
          platform: 'YOUTUBE',
        });

      await t.service.patch('org_1', { isDeleted: true });

      expect(t.rows('credential').map((row) => row.dataDeletionDueAt)).toEqual([
        expect.any(Date),
        null,
      ]);
    });

    it('keeps the organization when its dependencies cannot be read', async () => {
      t.world.onQuery = (statement) => {
        if (statement === 'contentLearningDependency.findMany')
          throw new Error('dependency failure');
      };

      await expect(t.service.remove('org_1')).rejects.toThrow(
        'dependency failure',
      );
      expect(t.organization('org_1').isDeleted).toBe(false);
      expect(revisions()).toEqual([0, 0]);
    });

    it('rolls back when an account changes before its revision is bumped', async () => {
      t.world.onQuery = (statement) => {
        if (statement === 'contentLearningAccount.updateMany')
          Object.assign(t.rows('contentLearningAccount')[0], {
            isDeleted: true,
          });
      };

      await expect(t.service.remove('org_1')).rejects.toThrow(
        'account changed during organization invalidation',
      );
      expect(t.organization('org_1').isDeleted).toBe(false);
      expect(validity()).toEqual([true, true]);
    });

    it('rolls back when an account appears while the rows are locked', async () => {
      t.world.onQuery = (statement) => {
        if (statement !== 'organization.findFirst') return;
        t.world.onQuery = (next) => {
          if (next !== 'contentLearningAccount.findMany') return;
          t.world.onQuery = () => {
            t.world.onQuery = () => {};
            t.seed('contentLearningAccount', {
              id: 'late',
              organizationId: 'org_1',
            });
          };
        };
      };

      await expect(t.service.remove('org_1')).rejects.toThrow(
        'discovery changed during mutation',
      );
      expect(t.organization('org_1').isDeleted).toBe(false);
    });
  });
});
