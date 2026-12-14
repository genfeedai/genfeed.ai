import {
  type AuthBootstrapRequest,
  AuthBootstrapService,
} from '@api/auth/services/auth-bootstrap.service';
import { organizationIssuerLookup } from '@api/authorization/brand-access/actor-api-key.fixture';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import type { AccessBootstrapCachePayload } from '@api/common/services/access-bootstrap-cache.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { MemberRole } from '@genfeedai/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const runtime = vi.hoisted(() => ({ cloud: true }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => runtime.cloud,
}));
vi.mock('@api/helpers/utils/auth/auth.util', () => ({
  getIsSuperAdmin: () => false,
  getStripeSubscriptionStatus: () => '',
  getSubscriptionTier: () => '',
}));

const request = {
  user: {
    id: 'opaque-user',
    userId: 'opaque-user',
    organizationId: 'org-a',
    brandId: 'brand-a',
  },
  context: {
    userId: 'opaque-user',
    organizationId: 'org-a',
    brandId: 'brand-a',
  },
} as AuthBootstrapRequest;

function fixture() {
  const member = {
    role: { key: MemberRole.USER },
    brands: [{ id: 'brand-a' }],
  };
  const findMember = vi.fn().mockResolvedValue(member);
  const findKey = vi
    .fn()
    .mockResolvedValue({ scopes: ['read', 'write', 'admin'] });
  const policy = new BrandAccessService({
    organization: { findFirst: organizationIssuerLookup(findKey, 'org-a') },
    member: { findFirst: findMember },
  } as unknown as PrismaService);
  const stamp = '2026-01-01T00:00:00.000Z';
  const rows = [
    { id: 'brand-a', label: 'Visible', slug: 'visible', updatedAt: stamp },
    { id: 'brand-b', label: 'Hidden', slug: 'hidden', updatedAt: stamp },
  ];
  // Stands in for the database behind the real reuse check: rows come back only
  // for the organization and ids the query asked for.
  const findVersions = vi
    .fn()
    .mockImplementation(
      async ({
        take,
        where,
      }: {
        take: number;
        where: { organizationId: string; id?: { in: string[] } };
      }) =>
        rows
          .filter(
            (brand) =>
              where.organizationId === 'org-a' &&
              (where.id === undefined || where.id.in.includes(brand.id)),
          )
          .slice(0, take)
          .map(({ id, updatedAt }) => ({ id, updatedAt: new Date(updatedAt) })),
    );
  const logos = new Map<string, string>();
  const attachBrandKitAssetRelations = vi
    .fn()
    .mockImplementation(async (brands: Array<{ id: string }>) =>
      brands.map((brand) => ({ ...brand, logo: logos.get(brand.id) })),
    );
  const findForOrganization = vi
    .fn()
    .mockImplementation(
      async (_orgId: string, options: { brandIds?: string[] }) =>
        rows
          .filter(
            (brand) =>
              options.brandIds === undefined ||
              options.brandIds.includes(brand.id),
          )
          .map((brand) => ({ ...brand, logo: logos.get(brand.id) })),
    );
  let cache: AccessBootstrapCachePayload | null = null;
  const get = vi.fn().mockImplementation(async () => cache);
  const set = vi
    .fn()
    .mockImplementation(
      async (
        _user: string,
        _org: string,
        payload: AccessBootstrapCachePayload,
      ) => {
        cache = payload;
      },
    );
  const review = vi.fn().mockResolvedValue({
    approvedCount: 0,
    changesRequestedCount: 0,
    pendingCount: 1,
    readyCount: 0,
    recentItems: [],
    rejectedCount: 0,
  });
  type Dependencies = ConstructorParameters<typeof AuthBootstrapService>;
  const brandsService = {
    attachBrandKitAssetRelations,
    brandAccessService: policy,
    findForOrganization,
    prisma: { brand: { findMany: findVersions } },
    reuseBootstrapBrands: BrandsService.prototype.reuseBootstrapBrands,
  };
  const service = new AuthBootstrapService(
    { get, set } as unknown as Dependencies[0],
    brandsService as unknown as Dependencies[1],
    {
      getOrganizationCreditsBalance: vi.fn().mockResolvedValue(0),
    } as unknown as Dependencies[2],
    { getReviewInboxSummary: review } as unknown as Dependencies[3],
    {
      findOne: vi.fn().mockResolvedValue(member),
    } as unknown as Dependencies[4],
    { findOne: vi.fn().mockResolvedValue({}) } as unknown as Dependencies[5],
    {
      getStreakSummary: vi.fn().mockResolvedValue(null),
    } as unknown as Dependencies[6],
    {
      findOne: vi
        .fn()
        .mockResolvedValue({ id: 'opaque-user', isOnboardingCompleted: true }),
    } as unknown as Dependencies[7],
    {
      canAffordDefaultGeneration: vi.fn().mockResolvedValue(true),
    } as unknown as Dependencies[8],
    {
      resolve: vi
        .fn()
        .mockResolvedValue({ isNeverPaid: false, threshold: null }),
    } as unknown as Dependencies[9],
  );
  return {
    member,
    findKey,
    findMember,
    service,
    findForOrganization,
    findVersions,
    logos,
    review,
    rows,
    get,
    set,
  };
}

describe('Cloud bootstrap brand reuse on a warm cache', () => {
  beforeEach(() => {
    runtime.cloud = true;
  });

  async function warmedOwner() {
    const f = fixture();
    f.member.role.key = MemberRole.OWNER;
    f.member.brands = [];
    await f.service.getBootstrap(request);
    f.findForOrganization.mockClear();
    return f;
  }

  it('serves unchanged brands from the cache without loading the rows again', async () => {
    const f = await warmedOwner();
    const warm = await f.service.getBootstrap(request);
    expect(warm.brands.map((brand) => brand.id)).toEqual([
      'brand-a',
      'brand-b',
    ]);
    expect(f.findForOrganization).not.toHaveBeenCalled();
  });

  it('keeps kit assets live while reusing cached rows', async () => {
    const f = await warmedOwner();
    f.logos.set('brand-a', 'new-logo');
    const warm = await f.service.getBootstrap(request);
    expect(warm.brands[0]).toMatchObject({ id: 'brand-a', logo: 'new-logo' });
    expect(f.findForOrganization).not.toHaveBeenCalled();
  });

  it('reloads a brand written since it was cached', async () => {
    const f = await warmedOwner();
    Object.assign(f.rows[0], {
      label: 'Renamed',
      updatedAt: '2026-01-02T00:00:00.000Z',
    });
    const warm = await f.service.getBootstrap(request);
    expect(warm.brands[0]).toMatchObject({ id: 'brand-a', label: 'Renamed' });
  });

  it('drops a deleted brand without loading the rows again', async () => {
    const f = await warmedOwner();
    f.rows.splice(0, 1);
    const warm = await f.service.getBootstrap(request);
    expect(warm.brands.map((brand) => brand.id)).toEqual(['brand-b']);
    expect(warm.access.brandId).toBe('brand-b');
    expect(f.findForOrganization).not.toHaveBeenCalled();
  });

  it('reloads when the live scope reaches a brand the cache was built without', async () => {
    const f = fixture();
    await f.service.getBootstrap(request);
    f.member.role.key = MemberRole.OWNER;
    const promoted = await f.service.getBootstrap(request);
    expect(promoted.brands.map((brand) => brand.id)).toEqual([
      'brand-a',
      'brand-b',
    ]);
  });

  it('serves a restricted actor only their brands from a wider cache', async () => {
    const f = await warmedOwner();
    f.member.role.key = MemberRole.USER;
    f.member.brands = [{ id: 'brand-b' }];
    const restricted = await f.service.getBootstrap(request);
    expect(restricted.brands.map((brand) => brand.id)).toEqual(['brand-b']);
    expect(restricted.access.brandId).toBe('brand-b');
    expect(f.findForOrganization).not.toHaveBeenCalled();
  });
});

describe('Cloud bootstrap live brand policy across warmed caches', () => {
  beforeEach(() => {
    runtime.cloud = true;
  });
  it('returns only assigned brands and removes revoked cached current-brand preference', async () => {
    const f = fixture();
    const initial = await f.service.getBootstrap(request);
    expect(initial.brands.map((brand) => brand.id)).toEqual(['brand-a']);
    expect(initial.access.brandId).toBe('brand-a');
    f.member.brands = [];
    const revoked = await f.service.getBootstrap(request);
    expect(revoked.brands).toEqual([]);
    expect(revoked.access.brandId).toBe('');
    expect(JSON.stringify(revoked)).not.toContain('hidden');
    expect(f.findMember).toHaveBeenCalledTimes(2);
    expect(f.findVersions).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: { in: [] }, isDeleted: false, organizationId: 'org-a' },
      }),
    );
  });
  it('rechecks live role downgrade before returning cached owner brand rows', async () => {
    const f = fixture();
    f.member.role.key = MemberRole.OWNER;
    expect((await f.service.getBootstrap(request)).brands).toHaveLength(2);
    f.member.role.key = MemberRole.CREATOR;
    f.member.brands = [];
    const downgraded = await f.service.getBootstrap(request);
    expect(downgraded.brands).toEqual([]);
    expect(downgraded.access.memberRole).toBe(MemberRole.CREATOR);
  });
  it('does not query an undefined brand review scope after warmed overview revocation', async () => {
    const f = fixture();
    await f.service.getOverviewBootstrap(request);
    expect(f.review).toHaveBeenCalledWith('org-a', 'brand-a', 5);
    f.member.brands = [];
    const revoked = await f.service.getOverviewBootstrap(request);
    expect(revoked.reviewInbox.pendingCount).toBe(0);
    expect(revoked.reviewInbox.recentItems).toEqual([]);
    expect(f.review).toHaveBeenCalledOnce();
  });
  it('applies capped API-key effective role before resolving a cached privileged session', async () => {
    const f = fixture();
    f.member.role.key = MemberRole.OWNER;
    f.member.brands = [];
    await f.service.getBootstrap(request);
    const keyUser = {
      id: 'opaque-user',
      userId: 'opaque-user',
      organizationId: 'org-a',
      brandId: 'brand-a',
      isApiKey: true,
      apiKeyId: 'key-a',
      scopes: ['read'],
    };
    const keyRequest = Object.assign({}, request, { user: keyUser });
    const key = await f.service.getBootstrap(keyRequest);
    expect(key.brands).toEqual([]);
    expect(key.access.memberRole).toBe(MemberRole.USER);
    const admin = await f.service.getBootstrap(
      Object.assign({}, keyRequest, {
        user: { ...keyUser, scopes: ['admin'] },
      }),
    );
    expect(admin.brands).toHaveLength(2);
  });
  it('binds warmed bootstrap reads to the live key and intersects current scopes', async () => {
    const f = fixture();
    f.member.role.key = MemberRole.OWNER;
    f.member.brands = [];
    await f.service.getBootstrap(request);
    f.findKey.mockResolvedValue({ scopes: ['read'] });
    const keyRequest = Object.assign({}, request, {
      user: {
        ...request.user,
        isApiKey: true,
        apiKeyId: 'key-a',
        scopes: ['admin'],
      },
    });
    const result = await f.service.getBootstrap(keyRequest);
    expect(result.brands).toEqual([]);
    expect(result.access.memberRole).toBe(MemberRole.USER);
    expect(f.findKey).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          apiKeys: {
            some: expect.objectContaining({
              id: 'key-a',
              userId: 'opaque-user',
              isRevoked: false,
            }),
          },
        },
      }),
    );
    f.findKey.mockResolvedValue(null);
    await expect(f.service.getBootstrap(keyRequest)).rejects.toThrow(
      'Brand access denied',
    );
  });
});
