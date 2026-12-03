import type { IBetterAuthResolvedIdentity } from '@api/auth/better-auth/better-auth.types';
import type { BrandsService } from '@api/collections/brands/services/brands.service';
import type { MembersService } from '@api/collections/members/services/members.service';
import type { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import type { UserSetupService } from '@api/collections/users/services/user-setup.service';
import type { UsersService } from '@api/collections/users/services/users.service';
import type { BetterAuthIdentityCacheService } from '@api/common/services/better-auth-identity-cache.service';
import { UnauthorizedException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BetterAuthIdentityResolverService } from './better-auth-identity-resolver.service';

/** In-memory stand-in with the same read-epoch / set-if-unchanged contract. */
class FakeIdentityCache {
  readonly entries = new Map<string, IBetterAuthResolvedIdentity>();
  private readonly epochs = new Map<string, number>();
  isAvailable = true;

  async get(userId: string): Promise<IBetterAuthResolvedIdentity | null> {
    return this.isAvailable ? (this.entries.get(userId) ?? null) : null;
  }

  async readEpoch(userId: string): Promise<string | null> {
    return this.isAvailable ? String(this.epochs.get(userId) ?? 0) : null;
  }

  async setIfUnchanged(
    userId: string,
    identity: IBetterAuthResolvedIdentity,
    epoch: string | null,
  ): Promise<void> {
    if (!this.isAvailable || epoch === null) {
      return;
    }
    if (String(this.epochs.get(userId) ?? 0) === epoch) {
      this.entries.set(userId, identity);
    }
  }

  async invalidateForUser(userId: string): Promise<void> {
    this.epochs.set(userId, (this.epochs.get(userId) ?? 0) + 1);
    this.entries.delete(userId);
  }
}

describe('BetterAuthIdentityResolverService', () => {
  let usersService: {
    findOne: ReturnType<typeof vi.fn>;
    patch: ReturnType<typeof vi.fn>;
  };
  let organizationsService: { findAll: ReturnType<typeof vi.fn> };
  let brandsService: { findOne: ReturnType<typeof vi.fn> };
  let membersService: {
    findActiveForUserAccess: ReturnType<typeof vi.fn>;
  };
  let identityCache: FakeIdentityCache;
  let userSetupService: {
    initializeUserResources: ReturnType<typeof vi.fn>;
  };
  let resolver: BetterAuthIdentityResolverService;

  beforeEach(() => {
    usersService = { findOne: vi.fn(), patch: vi.fn() };
    organizationsService = { findAll: vi.fn() };
    brandsService = { findOne: vi.fn() };
    membersService = {
      findActiveForUserAccess: vi.fn().mockResolvedValue([]),
    };
    identityCache = new FakeIdentityCache();
    userSetupService = {
      initializeUserResources: vi.fn(),
    };

    resolver = new BetterAuthIdentityResolverService(
      usersService as unknown as UsersService,
      organizationsService as unknown as OrganizationsService,
      brandsService as unknown as BrandsService,
      membersService as unknown as MembersService,
      identityCache as unknown as BetterAuthIdentityCacheService,
      userSetupService as unknown as UserSetupService,
    );
  });

  it('throws Unauthorized when the user does not exist', async () => {
    usersService.findOne.mockResolvedValue(null);

    await expect(resolver.resolve('missing')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(usersService.findOne).toHaveBeenCalledWith(
      { id: 'missing', isDeleted: false },
      [],
    );
  });

  it.each([
    ['a permanent ban', { banned: true, banExpires: null }],
    [
      'a ban that has not expired',
      { banned: true, banExpires: new Date(Date.now() + 60_000) },
    ],
  ])('refuses a user under %s', async (_label, ban) => {
    usersService.findOne.mockResolvedValue({ id: 'user_1', ...ban });

    await expect(resolver.resolve('user_1')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(membersService.findActiveForUserAccess).not.toHaveBeenCalled();
    expect(identityCache.entries.size).toBe(0);
  });

  it('resolves a user whose ban has expired', async () => {
    usersService.findOne.mockResolvedValue({
      banExpires: new Date(Date.now() - 60_000),
      banned: true,
      id: 'user_1',
    });
    userSetupService.initializeUserResources.mockResolvedValue({
      brand: { id: 'brand_1' },
      organization: { id: 'org_1' },
    });

    await expect(resolver.resolve('user_1')).resolves.toMatchObject({
      userId: 'user_1',
    });
  });

  it('does not attach an owned organization without an active membership and provisions instead', async () => {
    usersService.findOne.mockResolvedValue({
      id: 'user_1',
      lastUsedOrganizationId: 'org_owned',
      platformRole: 'SUPERADMIN',
    });
    membersService.findActiveForUserAccess.mockResolvedValue([]);
    userSetupService.initializeUserResources.mockResolvedValue({
      brand: { id: 'brand_1' },
      organization: { id: 'org_1' },
    });

    const identity = await resolver.resolve('user_1');

    expect(identity).toEqual({
      brandId: 'brand_1',
      isSuperAdmin: true,
      organizationId: 'org_1',
      userId: 'user_1',
    });
    expect(organizationsService.findAll).not.toHaveBeenCalled();
    expect(userSetupService.initializeUserResources).toHaveBeenCalledWith(
      'user_1',
      undefined,
      { email: null, name: null },
    );
    expect(usersService.patch).toHaveBeenCalledWith('user_1', {
      lastUsedOrganizationId: 'org_1',
    });
  });

  it('does not treat organization admins as platform superadmins', async () => {
    usersService.findOne.mockResolvedValue({
      id: 'user_org_admin',
      platformRole: 'USER',
    });
    membersService.findActiveForUserAccess.mockResolvedValue([
      {
        currentBrandId: 'brand_admin',
        organizationId: 'org_admin',
        role: { key: 'admin' },
      },
    ]);
    organizationsService.findAll.mockResolvedValue({
      docs: [{ id: 'org_admin' }],
    });
    brandsService.findOne.mockResolvedValue({ id: 'brand_admin' });

    const identity = await resolver.resolve('user_org_admin');

    expect(identity).toEqual({
      brandId: 'brand_admin',
      isSuperAdmin: false,
      organizationId: 'org_admin',
      userId: 'user_org_admin',
    });
  });

  it('falls back to a membership organization when the user owns none, but leaves brandId unset without a currentBrandId', async () => {
    usersService.findOne.mockResolvedValue({ id: 'user_2' });
    membersService.findActiveForUserAccess.mockResolvedValue([
      { organizationId: 'org_member' },
    ]);
    organizationsService.findAll.mockResolvedValue({
      docs: [{ id: 'org_member' }],
    });

    const identity = await resolver.resolve('user_2');

    expect(identity.organizationId).toBe('org_member');
    // #5295: there is no "any org brand" fallback. A member with no
    // currentBrandId resolves to an unset brandId, not a guessed brand.
    expect(identity.brandId).toBeUndefined();
    expect(identity.isSuperAdmin).toBe(false);
    expect(brandsService.findOne).not.toHaveBeenCalled();
  });

  it("resolves the member's currentBrandId for the organization", async () => {
    usersService.findOne.mockResolvedValue({ id: 'user_3' });
    organizationsService.findAll.mockResolvedValue({ docs: [{ id: 'org_3' }] });
    membersService.findActiveForUserAccess.mockResolvedValue([
      { currentBrandId: 'brand_last', organizationId: 'org_3' },
    ]);
    brandsService.findOne.mockResolvedValue({ id: 'brand_last' });

    const identity = await resolver.resolve('user_3');

    expect(identity.brandId).toBe('brand_last');
    expect(brandsService.findOne).toHaveBeenCalledWith({
      id: 'brand_last',
      isDeleted: false,
      organizationId: 'org_3',
    });
    expect(usersService.patch).toHaveBeenCalledWith('user_3', {
      lastUsedOrganizationId: 'org_3',
    });
  });

  // #5295: better-auth-identity-resolver.service.ts:233-240 used to fall back
  // to an arbitrary "any org brand" `findOne` when the member's own
  // currentBrandId no longer resolved (e.g. a delete raced the read). That let
  // generation silently continue against a brand the member never selected.
  it('leaves brandId unset — never guesses another brand — when currentBrandId no longer resolves', async () => {
    usersService.findOne.mockResolvedValue({ id: 'user_stale_brand' });
    organizationsService.findAll.mockResolvedValue({
      docs: [{ id: 'org_stale_brand' }],
    });
    membersService.findActiveForUserAccess.mockResolvedValue([
      { currentBrandId: 'brand_deleted', organizationId: 'org_stale_brand' },
    ]);
    // The member's currentBrandId points at a brand that no longer resolves
    // (soft-deleted, or reassigned away mid-request).
    brandsService.findOne.mockResolvedValue(null);

    const identity = await resolver.resolve('user_stale_brand');

    expect(identity.organizationId).toBe('org_stale_brand');
    expect(identity.brandId).toBeUndefined();
    expect(brandsService.findOne).toHaveBeenCalledTimes(1);
    expect(brandsService.findOne).toHaveBeenCalledWith({
      id: 'brand_deleted',
      isDeleted: false,
      organizationId: 'org_stale_brand',
    });
  });

  // epic #735, Phase C — active org is DB-authoritative via User.lastUsedOrganizationId
  // (validated against live membership), so multi-org switching works without legacy auth provider.
  it('prefers the user lastUsedOrganizationId when the user is a member', async () => {
    usersService.findOne.mockResolvedValue({
      id: 'user_4',
      lastUsedOrganizationId: 'org_pref',
    });
    membersService.findActiveForUserAccess.mockResolvedValue([
      { currentBrandId: 'brand_pref', organizationId: 'org_pref' },
    ]);
    organizationsService.findAll.mockResolvedValue({
      docs: [{ id: 'org_pref' }],
    });
    brandsService.findOne.mockResolvedValue({ id: 'brand_pref' });

    const identity = await resolver.resolve('user_4');

    expect(identity.organizationId).toBe('org_pref');
    expect(identity.brandId).toBe('brand_pref');
    expect(organizationsService.findAll).toHaveBeenCalledWith(
      {
        select: { id: true },
        where: { id: { in: ['org_pref'] }, isDeleted: false },
      },
      { pagination: false },
      false,
    );
    expect(usersService.patch).not.toHaveBeenCalled();
  });

  it('ignores a stale lastUsed organization and recovers the live membership org', async () => {
    usersService.findOne.mockResolvedValue({
      id: 'user_stale',
      lastUsedOrganizationId: 'org_stale',
    });
    membersService.findActiveForUserAccess.mockResolvedValue([
      { currentBrandId: 'brand_live', organizationId: 'org_live' },
    ]);
    organizationsService.findAll.mockResolvedValue({
      docs: [{ id: 'org_live' }],
    });
    brandsService.findOne.mockResolvedValue({ id: 'brand_live' });

    const identity = await resolver.resolve('user_stale');

    expect(identity.organizationId).toBe('org_live');
    expect(identity.brandId).toBe('brand_live');
    expect(organizationsService.findAll).toHaveBeenCalledWith(
      {
        select: { id: true },
        where: { id: { in: ['org_live'] }, isDeleted: false },
      },
      { pagination: false },
      false,
    );
    expect(usersService.patch).toHaveBeenCalledWith('user_stale', {
      lastUsedOrganizationId: 'org_live',
    });
  });

  it('resolves multiple membership organizations with one projected query', async () => {
    usersService.findOne.mockResolvedValue({
      id: 'user_multi',
      lastUsedOrganizationId: 'org_deleted',
    });
    membersService.findActiveForUserAccess.mockResolvedValue([
      { organizationId: 'org_deleted' },
      { organizationId: 'org_missing' },
      { currentBrandId: 'brand_live', organizationId: 'org_live' },
      { organizationId: 'org_live' },
    ]);
    organizationsService.findAll.mockResolvedValue({
      docs: [{ id: 'org_live' }],
    });
    brandsService.findOne.mockResolvedValue({ id: 'brand_live' });

    const identity = await resolver.resolve('user_multi');

    expect(identity.organizationId).toBe('org_live');
    expect(organizationsService.findAll).toHaveBeenCalledTimes(1);
    expect(organizationsService.findAll).toHaveBeenCalledWith(
      {
        select: { id: true },
        where: {
          id: { in: ['org_deleted', 'org_missing', 'org_live'] },
          isDeleted: false,
        },
      },
      { pagination: false },
      false,
    );
  });

  // Library-loading bug (images/videos/gifs/agent-* list endpoints): an
  // active membership row whose organization can no longer be resolved (e.g.
  // soft-deleted org, orphaned member row) must not silently resolve to
  // `organizationId: undefined`. Downstream, every
  // `{ organization: identity.organizationId } OR { userId: currentUser }`
  // list filter treats an `undefined` organization branch as a no-op entry
  // that BaseService.normalizeWhere drops from the OR array — collapsing the
  // query to "created by me only" and returning 200 OK with 0 results for
  // teammate-created content, with no visible error anywhere. Fail loudly
  // instead so the real data problem (an inaccessible org for a live member
  // row) surfaces immediately rather than presenting as a silent empty list.
  it('throws Unauthorized instead of silently returning an undefined organizationId when every membership organization fails to resolve', async () => {
    usersService.findOne.mockResolvedValue({ id: 'user_orphaned' });
    membersService.findActiveForUserAccess.mockResolvedValue([
      { organizationId: 'org_soft_deleted' },
    ]);
    organizationsService.findAll.mockResolvedValue({ docs: [] });

    await expect(resolver.resolve('user_orphaned')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(organizationsService.findAll).toHaveBeenCalledWith(
      {
        select: { id: true },
        where: { id: { in: ['org_soft_deleted'] }, isDeleted: false },
      },
      { pagination: false },
      false,
    );
    expect(brandsService.findOne).not.toHaveBeenCalled();
    expect(usersService.patch).not.toHaveBeenCalled();
  });

  it('provisions a workspace when a signed-in user has no membership and no owned org', async () => {
    usersService.findOne.mockResolvedValue({
      email: 'vincent@shipshit.dev',
      id: 'user_no_memberships',
      name: 'Vincent',
    });
    membersService.findActiveForUserAccess.mockResolvedValue([]);
    userSetupService.initializeUserResources.mockResolvedValue({
      brand: { id: 'brand_new' },
      organization: { id: 'org_new' },
    });

    const identity = await resolver.resolve('user_no_memberships');

    expect(userSetupService.initializeUserResources).toHaveBeenCalledWith(
      'user_no_memberships',
      undefined,
      { email: 'vincent@shipshit.dev', name: 'Vincent' },
    );
    expect(organizationsService.findAll).not.toHaveBeenCalled();
    expect(identity).toEqual({
      brandId: 'brand_new',
      isSuperAdmin: false,
      organizationId: 'org_new',
      userId: 'user_no_memberships',
    });
    expect(usersService.patch).toHaveBeenCalledWith('user_no_memberships', {
      lastUsedOrganizationId: 'org_new',
    });
  });

  it('keeps the session usable when workspace provisioning fails', async () => {
    usersService.findOne.mockResolvedValue({ id: 'user_no_memberships' });
    membersService.findActiveForUserAccess.mockResolvedValue([]);
    userSetupService.initializeUserResources.mockRejectedValue(
      new Error('db down'),
    );

    const identity = await resolver.resolve('user_no_memberships');

    expect(identity.organizationId).toBeUndefined();
    expect(identity.brandId).toBeUndefined();
    expect(usersService.patch).not.toHaveBeenCalled();
  });

  it('returns the cached identity without touching the database on a cache hit', async () => {
    const cachedIdentity = {
      brandId: 'brand_c',
      isSuperAdmin: false,
      organizationId: 'org_c',
      userId: 'user_c',
    };
    identityCache.entries.set('user_c', cachedIdentity);

    const identity = await resolver.resolve('user_c');

    expect(identity).toEqual(cachedIdentity);
    expect(usersService.findOne).not.toHaveBeenCalled();
    expect(membersService.findActiveForUserAccess).not.toHaveBeenCalled();
    expect(organizationsService.findAll).not.toHaveBeenCalled();
    expect(brandsService.findOne).not.toHaveBeenCalled();
    expect(identityCache.entries.get('user_c')).toEqual(cachedIdentity);
  });

  it('caches the resolved identity after a cache miss', async () => {
    usersService.findOne.mockResolvedValue({ id: 'user_5' });
    membersService.findActiveForUserAccess.mockResolvedValue([
      { organizationId: 'org_5' },
    ]);
    organizationsService.findAll.mockResolvedValue({ docs: [{ id: 'org_5' }] });

    const identity = await resolver.resolve('user_5');

    expect(identityCache.entries.get('user_5')).toEqual(identity);
    expect(usersService.patch).toHaveBeenCalledWith('user_5', {
      lastUsedOrganizationId: 'org_5',
    });
  });

  it('does not cache when resolution throws', async () => {
    usersService.findOne.mockResolvedValue(null);

    await expect(resolver.resolve('missing')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(identityCache.entries.size).toBe(0);
  });

  it('does not store an identity that has no organization', async () => {
    usersService.findOne.mockResolvedValue({ id: 'user_setup' });
    membersService.findActiveForUserAccess.mockResolvedValue([]);
    userSetupService.initializeUserResources.mockRejectedValue(
      new Error('setup failed'),
    );

    const identity = await resolver.resolve('user_setup');

    expect(identity.organizationId).toBeUndefined();
    expect(identityCache.entries.size).toBe(0);
  });

  it('does not store the pre-switch identity when an invalidation lands mid-resolve', async () => {
    let members = [{ organizationId: 'org_old' }];
    usersService.findOne.mockResolvedValue({ id: 'user_sw' });
    membersService.findActiveForUserAccess.mockImplementation(async () => {
      const snapshot = members;
      // The organization switch commits and invalidates while this resolve
      // is still in flight.
      members = [{ organizationId: 'org_new' }];
      await identityCache.invalidateForUser('user_sw');
      return snapshot;
    });
    organizationsService.findAll.mockImplementation(
      async (query: { where: { id: { in: string[] } } }) => ({
        docs: query.where.id.in.map((id) => ({ id })),
      }),
    );

    const inFlight = await resolver.resolve('user_sw');
    expect(inFlight.organizationId).toBe('org_old');
    expect(identityCache.entries.has('user_sw')).toBe(false);

    membersService.findActiveForUserAccess.mockImplementation(
      async () => members,
    );
    const next = await resolver.resolve('user_sw');

    expect(next.organizationId).toBe('org_new');
    expect(identityCache.entries.get('user_sw')?.organizationId).toBe(
      'org_new',
    );
  });

  it('still returns the identity when the cache is unavailable', async () => {
    identityCache.isAvailable = false;
    usersService.findOne.mockResolvedValue({ id: 'user_nc' });
    membersService.findActiveForUserAccess.mockResolvedValue([
      { organizationId: 'org_nc' },
    ]);
    organizationsService.findAll.mockResolvedValue({
      docs: [{ id: 'org_nc' }],
    });

    const identity = await resolver.resolve('user_nc');

    expect(identity.organizationId).toBe('org_nc');
    expect(identityCache.entries.size).toBe(0);
  });
});
