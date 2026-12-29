// Real, complete OrganizationCategory (the BaseService query normalizer reads
// enum value sets from this namespace directly — the hand-rolled version here
// was missing AGENCY) plus real getModelMeta/PRISMA_MODEL_METADATA.Organization
// via the light @genfeedai/prisma/testing subpath.
vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { OrganizationCategory } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import {
  getTenantContext,
  runWithTenantContext,
} from '@libs/prisma/tenant-context';
import { BadRequestException } from '@nestjs/common';

describe('OrganizationsService', () => {
  const organizationDelegate = {
    count: vi.fn(),
    create: vi.fn(),
    findFirst: vi.fn(),
    update: vi.fn(),
  };
  const brandDelegate = {
    findMany: vi.fn(),
    update: vi.fn(),
  };
  const cacheInvalidationService = { invalidate: vi.fn() };
  const accessBootstrapCacheService = {
    invalidateForOrganization: vi.fn().mockResolvedValue(undefined),
  };
  const prisma = asPrismaService({
    brand: brandDelegate,
    organization: organizationDelegate,
  });
  const logger = createMockLogger();

  let service: OrganizationsService;

  beforeEach(() => {
    vi.clearAllMocks();
    brandDelegate.findMany.mockResolvedValue([]);
    service = new OrganizationsService(
      prisma,
      logger,
      cacheInvalidationService as never,
      accessBootstrapCacheService as never,
    );
  });

  it('does not load the webhook secret with an organization', async () => {
    organizationDelegate.findFirst.mockResolvedValue({ id: 'org_1' });

    await service.findOne({ _id: 'org_1' });

    const [{ include }] = organizationDelegate.findFirst.mock.calls[0];
    expect(include.settings.select).toHaveProperty('webhookEndpoint', true);
    expect(include.settings.select).not.toHaveProperty('webhookSecret');
  });

  it('normalizes app organization category values before create', async () => {
    organizationDelegate.create.mockResolvedValue({
      category: 'BUSINESS',
      id: 'org_1',
    });

    await service.create({
      category: OrganizationCategory.BUSINESS,
      label: 'Default Organization',
      slug: 'default-organization',
      userId: 'user_1',
    } as never);

    expect(organizationDelegate.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          category: 'BUSINESS',
        }),
      }),
    );
  });

  it('normalizes app organization category values before patch', async () => {
    organizationDelegate.update.mockResolvedValue({
      accountType: 'CREATOR',
      category: 'CREATOR',
      id: 'org_1',
    });

    await service.patch('org_1', {
      accountType: OrganizationCategory.CREATOR,
      category: OrganizationCategory.CREATOR,
    });

    expect(organizationDelegate.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          accountType: 'CREATOR',
          category: 'CREATOR',
        }),
      }),
    );
  });

  /**
   * REST audit #1354 — route collapse: PATCH /organizations/:id/slug was
   * removed in favor of the generic PATCH /organizations/:id. The slug
   * uniqueness guard formerly in the controller now lives in patch().
   */
  describe('patch() identity bootstrap invalidation', () => {
    it.each([{ label: 'Renamed' }, { slug: 'new-handle' }])(
      'invalidates organization bootstrap after saving %o',
      async (patch) => {
        organizationDelegate.findFirst.mockResolvedValue(null);
        organizationDelegate.update.mockResolvedValue({
          id: 'org_1',
          ...patch,
        });
        await service.patch('org_1', patch);
        expect(
          accessBootstrapCacheService.invalidateForOrganization,
        ).toHaveBeenCalledExactlyOnceWith('org_1');
      },
    );

    it('does not invalidate after a rejected identity update', async () => {
      organizationDelegate.findFirst.mockResolvedValue({
        id: 'org_other',
        slug: 'taken',
      });
      await expect(service.patch('org_1', { slug: 'taken' })).rejects.toThrow();
      expect(
        accessBootstrapCacheService.invalidateForOrganization,
      ).not.toHaveBeenCalled();
    });
  });

  describe('patch() slug uniqueness guard', () => {
    it('throws BadRequestException when the slug is taken by a different org', async () => {
      organizationDelegate.findFirst.mockResolvedValue({
        id: 'org_other',
        slug: 'taken-slug',
      });

      await expect(
        service.patch('org_1', { slug: 'taken-slug' }),
      ).rejects.toThrow('Slug "taken-slug" is already taken');

      expect(organizationDelegate.update).not.toHaveBeenCalled();
    });

    it('allows patching when the slug belongs to the same org', async () => {
      organizationDelegate.findFirst.mockResolvedValue({
        id: 'org_1',
        slug: 'my-slug',
      });
      organizationDelegate.update.mockResolvedValue({
        id: 'org_1',
        slug: 'my-slug',
      });

      await service.patch('org_1', { slug: 'my-slug' });

      expect(organizationDelegate.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ slug: 'my-slug' }),
        }),
      );
    });

    it('allows patching when the slug is unused', async () => {
      organizationDelegate.findFirst.mockResolvedValue(null);
      organizationDelegate.update.mockResolvedValue({
        id: 'org_1',
        slug: 'new-slug',
      });

      await service.patch('org_1', { slug: 'new-slug' });

      expect(organizationDelegate.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ slug: 'new-slug' }),
        }),
      );
    });

    it('skips the uniqueness check when slug is not part of the patch', async () => {
      organizationDelegate.update.mockResolvedValue({
        id: 'org_1',
        label: 'Renamed',
      });

      await service.patch('org_1', { label: 'Renamed' });

      expect(organizationDelegate.findFirst).not.toHaveBeenCalled();
      expect(organizationDelegate.update).toHaveBeenCalled();
    });
  });

  /**
   * REST audit #1354 — route collapse: POST /onboarding/prefix was removed
   * in favor of the generic PATCH /organizations/:id. The prefix
   * immutability + uniqueness guards formerly in OnboardingService.setPrefix()
   * now live in OrganizationsService.patch().
   */
  describe('patch() prefix immutability + uniqueness guard', () => {
    it('throws 404 when the organization does not exist', async () => {
      organizationDelegate.findFirst.mockResolvedValue(null);

      await expect(
        service.patch('org_missing', { prefix: 'GEN' }),
      ).rejects.toThrow('Organization not found');

      expect(organizationDelegate.update).not.toHaveBeenCalled();
    });

    it('throws 409 Conflict when the org already has a prefix', async () => {
      organizationDelegate.findFirst.mockResolvedValue({
        id: 'org_1',
        prefix: 'OLD',
      });

      await expect(service.patch('org_1', { prefix: 'NEW' })).rejects.toThrow(
        'Organization already has prefix "OLD". Prefix is immutable once set.',
      );

      expect(organizationDelegate.update).not.toHaveBeenCalled();
    });

    it('throws 409 Conflict when the prefix is already taken by another org', async () => {
      organizationDelegate.findFirst.mockResolvedValue({
        id: 'org_1',
        prefix: null,
      });
      organizationDelegate.count.mockResolvedValue(1);

      await expect(service.patch('org_1', { prefix: 'GEN' })).rejects.toThrow(
        'Prefix "GEN" is already taken',
      );

      expect(organizationDelegate.update).not.toHaveBeenCalled();
    });

    it('sets an uppercased prefix when the org has none and the prefix is unique', async () => {
      organizationDelegate.findFirst.mockResolvedValue({
        id: 'org_1',
        prefix: null,
      });
      organizationDelegate.count.mockResolvedValue(0);
      organizationDelegate.update.mockResolvedValue({
        id: 'org_1',
        prefix: 'GEN',
      });

      await service.patch('org_1', { prefix: 'gen' });

      expect(organizationDelegate.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ prefix: 'GEN' }),
        }),
      );
    });

    it('skips the prefix guard when prefix is not part of the patch', async () => {
      organizationDelegate.update.mockResolvedValue({
        id: 'org_1',
        label: 'Renamed',
      });

      await service.patch('org_1', { label: 'Renamed' });

      expect(organizationDelegate.findFirst).not.toHaveBeenCalled();
      expect(organizationDelegate.count).not.toHaveBeenCalled();
      expect(organizationDelegate.update).toHaveBeenCalled();
    });
  });

  /**
   * Regression tests for the onboarding /brand-setup 500: generateUniqueSlug()
   * was called without excludeOrgId, so an org's own current slug looked taken
   * by its own findFirst check (TOCTOU self-collision).
   */
  describe('generateUniqueSlug', () => {
    it('returns the base slug when unused', async () => {
      organizationDelegate.findFirst.mockResolvedValue(null);

      const slug = await service.generateUniqueSlug('Genfeed.ai');

      expect(slug).toBe('genfeed-ai');
      expect(organizationDelegate.findFirst).toHaveBeenCalledTimes(1);
    });

    it('appends an incrementing counter on collision', async () => {
      organizationDelegate.findFirst
        .mockResolvedValueOnce({ id: 'org_other' })
        .mockResolvedValueOnce({ id: 'org_other' })
        .mockResolvedValueOnce(null);

      const slug = await service.generateUniqueSlug('Genfeed.ai');

      expect(slug).toBe('genfeed-ai-3');
      expect(organizationDelegate.findFirst).toHaveBeenCalledTimes(3);
    });

    it('does not self-collide when excludeOrgId matches the org holding the slug', async () => {
      organizationDelegate.findFirst.mockImplementation(({ where }) => {
        // Simulate the org's own current slug excluded via `id: { not: excludeOrgId }`.
        if (where.id?.not === 'org_1') {
          return Promise.resolve(null);
        }
        return Promise.resolve({ id: 'org_1' });
      });

      const slug = await service.generateUniqueSlug('Genfeed.ai', 'org_1');

      expect(slug).toBe('genfeed-ai');
      expect(organizationDelegate.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: { not: 'org_1' },
          }),
        }),
      );
    });

    it('still detects a real collision with a different org when excludeOrgId is set', async () => {
      organizationDelegate.findFirst
        .mockResolvedValueOnce({ id: 'org_other' })
        .mockResolvedValueOnce(null);

      const slug = await service.generateUniqueSlug('Genfeed.ai', 'org_1');

      expect(slug).toBe('genfeed-ai-2');
    });

    it('treats a soft-deleted organization slug as reserved by the global unique constraint', async () => {
      organizationDelegate.findFirst
        .mockResolvedValueOnce({ id: 'org_deleted', isDeleted: true })
        .mockResolvedValueOnce(null);

      const slug = await service.generateUniqueSlug('Genfeed.ai');

      expect(slug).toBe('genfeed-ai-2');
      expect(organizationDelegate.findFirst).toHaveBeenNthCalledWith(1, {
        where: { slug: 'genfeed-ai' },
        select: { id: true },
      });
    });

    it('throws BadRequestException when the generated slug is too short', async () => {
      await expect(service.generateUniqueSlug('!!')).rejects.toThrow(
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
    ])('never hands out the reserved app route name "%s"', async (name) => {
      organizationDelegate.findFirst.mockResolvedValue(null);

      const slug = await service.generateUniqueSlug(name);

      expect(slug).toBe(`${name}-2`);
      expect(organizationDelegate.findFirst).toHaveBeenCalledTimes(1);
      expect(organizationDelegate.findFirst).toHaveBeenCalledWith({
        where: { slug: `${name}-2` },
        select: { id: true },
      });
    });
  });

  describe('reserved app route names', () => {
    it.each([
      'turbo',
      'Clipper',
      'editor',
      'motion',
      'playground',
      'storyboard',
    ])('rejects "%s" as an explicit slug on create', async (slug) => {
      await expect(
        service.create({ label: 'Acme', slug, userId: 'user_1' } as never),
      ).rejects.toThrow(BadRequestException);

      expect(organizationDelegate.create).not.toHaveBeenCalled();
    });

    it('rejects a reserved slug on patch before looking it up', async () => {
      await expect(service.patch('org_1', { slug: 'turbo' })).rejects.toThrow(
        'Slug "turbo" is reserved',
      );

      expect(organizationDelegate.findFirst).not.toHaveBeenCalled();
      expect(organizationDelegate.update).not.toHaveBeenCalled();
    });
  });

  describe('Expert Path defaults', () => {
    const expertOrganization = {
      accountType: 'EXPERT',
      id: 'org_1',
      label: 'Expert org',
    };

    it('turns publish approval on for every brand when the org becomes EXPERT', async () => {
      organizationDelegate.findFirst.mockResolvedValue(expertOrganization);
      organizationDelegate.update.mockResolvedValue(expertOrganization);
      brandDelegate.findMany.mockResolvedValue([
        { agentConfig: { voice: { tone: 'Direct' } }, id: 'brand_1' },
        {
          agentConfig: { autoPublish: { enabled: true } },
          id: 'brand_already_auto',
        },
      ]);

      await service.patch('org_1', { accountType: 'EXPERT' } as never);

      expect(brandDelegate.update).toHaveBeenCalledTimes(1);
      expect(brandDelegate.update).toHaveBeenCalledWith({
        data: {
          agentConfig: {
            autoPublish: { enabled: false, isApprovalRequired: true },
            voice: { tone: 'Direct' },
          },
        },
        where: { id: 'brand_1', isDeleted: false, organizationId: 'org_1' },
      });
      expect(
        accessBootstrapCacheService.invalidateForOrganization,
      ).toHaveBeenCalledWith('org_1');
    });

    it('applies the Expert brand defaults under the patched organization, not the superadmin tenant (CLOUD guard)', async () => {
      organizationDelegate.findFirst.mockResolvedValue(expertOrganization);
      organizationDelegate.update.mockResolvedValue(expertOrganization);
      brandDelegate.findMany.mockImplementation(async () => {
        expect(getTenantContext()?.organizationId).toBe('org_1');
        return [{ agentConfig: {}, id: 'brand_1' }];
      });

      await runWithTenantContext({ organizationId: 'org_admin' }, () =>
        service.patch('org_1', { accountType: 'EXPERT' } as never),
      );

      expect(brandDelegate.update).toHaveBeenCalledTimes(1);
    });

    it('leaves brands alone for other account types', async () => {
      organizationDelegate.findFirst.mockResolvedValue({
        accountType: 'CREATOR',
        id: 'org_1',
      });
      organizationDelegate.update.mockResolvedValue({ id: 'org_1' });

      await service.patch('org_1', { accountType: 'CREATOR' } as never);

      expect(brandDelegate.findMany).not.toHaveBeenCalled();
      expect(brandDelegate.update).not.toHaveBeenCalled();
      expect(
        accessBootstrapCacheService.invalidateForOrganization,
      ).toHaveBeenCalledWith('org_1');
    });

    it('leaves brands unchanged but refreshes cached identity when only the label changes', async () => {
      organizationDelegate.findFirst.mockResolvedValue({ id: 'org_1' });
      organizationDelegate.update.mockResolvedValue({ id: 'org_1' });

      await service.patch('org_1', { label: 'Renamed' } as never);

      expect(brandDelegate.update).not.toHaveBeenCalled();
      expect(
        accessBootstrapCacheService.invalidateForOrganization,
      ).toHaveBeenCalledExactlyOnceWith('org_1');
    });
  });
});

describe('organization learning withdrawal', () => {
  function fixture() {
    let row = { id: 'org', isDeleted: false };
    const accounts = [
      {
        id: 'a',
        organizationId: 'org',
        brandId: 'brand',
        credentialId: 'credential',
      },
    ];
    const order: string[] = [];
    const tx = {
      $queryRaw: vi.fn(async (sql) => {
        order.push(Array.isArray(sql) ? sql.join(' ') : sql.sql);
        return [{ id: 'locked' }];
      }),
      organization: {
        findFirst: vi.fn(async () => ({ ...row })),
        update: vi.fn(async ({ data }) => {
          row = { ...row, ...data };
          return { ...row };
        }),
      },
      contentLearningAccount: {
        findMany: vi.fn().mockResolvedValue(accounts),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      contentLearningDependency: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const transaction = vi.fn(async (callback) => {
      const before = { ...row };
      try {
        return await callback(tx);
      } catch (error) {
        row = before;
        throw error;
      }
    });
    const service = new OrganizationsService(
      { ...tx, $transaction: transaction } as never,
      { debug: vi.fn(), error: vi.fn() } as never,
    );
    return { service, tx, order, row: () => row };
  }
  it('withdraws through the actor with F before disabled/shadow accounts and organization source locks', async () => {
    const { service, tx, order } = fixture();
    await service.patch('org', { isDeleted: true });
    expect(order[0]).toContain('pg_advisory_xact_lock');
    expect(order[1]).toContain('content_learning_accounts');
    expect(order[2]).toContain('organizations');
    expect(tx.contentLearningAccount.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: 'org', isDeleted: false },
      }),
    );
    expect(tx.contentLearningDependency.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          sourceKind: 'organization',
          sourceId: 'org',
          sourceOrganizationId: 'org',
          isDeleted: false,
        },
      }),
    );
    expect(tx.contentLearningAccount.updateMany).toHaveBeenCalledTimes(1);
    await service.patch('org', { isDeleted: true });
    expect(tx.contentLearningAccount.updateMany).toHaveBeenCalledTimes(1);
  });
  it('internal remove shares the actor protocol and rolls back on dependency/revision failure', async () => {
    const first = fixture();
    first.tx.contentLearningDependency.findMany.mockRejectedValue(
      new Error('dependency failure'),
    );
    await expect(first.service.remove('org')).rejects.toThrow(
      'dependency failure',
    );
    expect(first.row().isDeleted).toBe(false);
    expect(first.tx.contentLearningAccount.updateMany).not.toHaveBeenCalled();
    const second = fixture();
    second.tx.contentLearningAccount.updateMany.mockResolvedValue({ count: 0 });
    await expect(second.service.remove('org')).rejects.toThrow(
      /account changed during organization invalidation/,
    );
    expect(second.row().isDeleted).toBe(false);
  });
});
