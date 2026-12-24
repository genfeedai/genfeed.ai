import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';

let mockCloudMode = true;
vi.mock('@genfeedai/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/config')>();
  return {
    ...actual,
    isCloudDeployment: () => mockCloudMode,
  };
});

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import type { BrandsService } from '@api/collections/brands/services/brands.service';
import type { MembersService } from '@api/collections/members/services/members.service';
import type { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import type { OrganizationDocument } from '@api/collections/organizations/schemas/organization.schema';
import type { OrganizationLogoService } from '@api/collections/organizations/services/organization-logo.service';
import type { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { OrganizationsOperationsService } from '@api/collections/organizations/services/organizations-operations.service';
import type { RolesService } from '@api/collections/roles/services/roles.service';
import type { UsersService } from '@api/collections/users/services/users.service';
import type { UserAccessCacheService } from '@api/common/services/user-access-cache.service';
import type { CacheService } from '@api/services/cache/cache.service';
import { SubscriptionTier } from '@genfeedai/contracts';
import { SINGLE_ORGANIZATION_LIMIT } from '@genfeedai/pricing';
import { HttpException, HttpStatus } from '@nestjs/common';
import type { EventEmitter2 } from '@nestjs/event-emitter';

describe('OrganizationsOperationsService', () => {
  const brandsService = {
    brandAccessService: { listAccessible: vi.fn().mockResolvedValue([]) },
    create: vi.fn(),
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
  };
  const membersService = {
    create: vi.fn(),
    remove: vi.fn(),
    findActiveForUserAccess: vi.fn(),
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
    setCurrentBrand: vi.fn(),
  };
  const organizationSettingsService = {
    ensureForOrganization: vi.fn(),
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
  };
  const organizationsService = {
    count: vi.fn(),
    create: vi.fn(),
    remove: vi.fn(),
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
    generateUniqueSlug: vi.fn(),
  };
  const rolesService = {
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
    create: vi.fn(),
  };
  const usersService = {
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
    patch: vi.fn(),
  };
  const billingAccountsService = {
    ensureForOrganization: vi.fn().mockResolvedValue({ id: 'ba_new' }),
  };
  const userAccessCacheService = { invalidateAll: vi.fn() };
  const organizationLogoService = {
    resolveBrandLogoUrls: vi.fn(),
    resolveLogoUrls: vi.fn(),
  };
  const eventEmitter = { emit: vi.fn() };
  // In-memory claim store with the real set-if-absent / owner-only-release
  // semantics; `cacheOutage` makes it report `unavailable` like a down cache.
  const claims = new Map<string, string>();
  let cacheOutage = false;
  const cacheService = {
    acquireOwnedClaim: async (key: string, token: string) => {
      if (cacheOutage) return 'unavailable';
      if (claims.has(key)) return 'duplicate';
      claims.set(key, token);
      return 'claimed';
    },
    releaseOwnedClaim: async (key: string, token: string) => {
      if (claims.get(key) !== token) return false;
      claims.delete(key);
      return true;
    },
  };
  const user = {
    brandId: 'brand_active',
    id: 'user_1',
    isSuperAdmin: false,
    organizationId: 'org_active',
    userId: 'user_1',
  } as User;
  const service = new OrganizationsOperationsService(
    billingAccountsService as unknown as BillingAccountsService,
    brandsService as unknown as BrandsService,
    membersService as unknown as MembersService,
    organizationSettingsService as unknown as OrganizationSettingsService,
    organizationsService as unknown as OrganizationsService,
    rolesService as unknown as RolesService,
    usersService as unknown as UsersService,
    userAccessCacheService as unknown as UserAccessCacheService,
    organizationLogoService as unknown as OrganizationLogoService,
    eventEmitter as unknown as EventEmitter2,
    cacheService as unknown as CacheService,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    claims.clear();
    cacheOutage = false;
    mockCloudMode = true;
    organizationSettingsService.findOne.mockResolvedValue({
      subscriptionTier: SubscriptionTier.FREE,
    });
    organizationsService.count.mockResolvedValue(0);
    organizationsService.generateUniqueSlug.mockResolvedValue('new-org');
    organizationsService.create.mockResolvedValue({
      id: 'org_new',
      label: 'New Org',
      slug: 'new-org',
    });
    organizationSettingsService.ensureForOrganization.mockResolvedValue({
      id: 'settings_new',
    });
    brandsService.create.mockResolvedValue({
      id: 'brand_new',
      label: 'New Org',
    });
    rolesService.findOne.mockResolvedValue({ id: 'role_owner', key: 'owner' });
    membersService.create.mockResolvedValue({ id: 'member_new' });
    membersService.setCurrentBrand.mockResolvedValue(undefined);
    usersService.findOne.mockResolvedValue({ id: 'user_1' });
    usersService.patch.mockResolvedValue({ id: 'user_1' });
    userAccessCacheService.invalidateAll.mockResolvedValue(undefined);
    organizationLogoService.resolveLogoUrls.mockResolvedValue(
      new Map([['org_a', 'https://cdn.test/logos/asset_1']]),
    );
  });

  describe('findMine', () => {
    it('deduplicates valid membership organizations and skips missing ids', async () => {
      membersService.findActiveForUserAccess.mockResolvedValue([
        { id: 'member_1', organizationId: 'org_a' },
        { id: 'member_2', organizationId: 'org_a' },
        { id: 'member_broken', organizationId: undefined },
      ]);
      organizationsService.findOne.mockResolvedValue({
        id: 'org_a',
        label: 'Org A',
        slug: 'org-a',
        userId: 'user_1',
      });
      brandsService.findOne.mockResolvedValue({
        id: 'brand_a',
        label: 'Brand A',
      });
      brandsService.brandAccessService.listAccessible.mockResolvedValue([
        { id: 'brand_a', label: 'Brand A', slug: 'brand-a' },
        { id: 'brand_b', label: 'Brand B', slug: 'brand-b' },
      ]);
      organizationLogoService.resolveBrandLogoUrls.mockResolvedValue(
        new Map([['brand_b', 'https://cdn.test/logos/brand_b']]),
      );

      await expect(service.findMine(user)).resolves.toEqual([
        {
          brand: { id: 'brand_a', label: 'Brand A' },
          brands: [
            {
              id: 'brand_a',
              label: 'Brand A',
              logoUrl: null,
              slug: 'brand-a',
            },
            {
              id: 'brand_b',
              label: 'Brand B',
              logoUrl: 'https://cdn.test/logos/brand_b',
              slug: 'brand-b',
            },
          ],
          id: 'org_a',
          isActive: false,
          isOwner: true,
          label: 'Org A',
          logoUrl: 'https://cdn.test/logos/asset_1',
          slug: 'org-a',
        },
      ]);
      expect(organizationLogoService.resolveLogoUrls).toHaveBeenCalledWith([
        'org_a',
      ]);
      expect(organizationLogoService.resolveBrandLogoUrls).toHaveBeenCalledWith(
        new Map([['org_a', ['brand_a', 'brand_b']]]),
      );
      expect(organizationsService.findOne).toHaveBeenCalledOnce();
      expect(organizationsService.findOne).toHaveBeenCalledWith({
        id: 'org_a',
        isDeleted: false,
      });
    });

    it('rejects membership discovery when identity has no canonical user id', async () => {
      const missingIdentity = {
        ...user,
        id: undefined,
        userId: undefined,
      } as unknown as User;

      const error = await service
        .findMine(missingIdentity)
        .catch((thrown: unknown) => thrown);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.BAD_REQUEST);
      expect(membersService.findActiveForUserAccess).not.toHaveBeenCalled();
    });
  });

  describe('canUserReadEntity', () => {
    const organization = (values: Record<string, unknown>) =>
      values as OrganizationDocument;

    it('allows an organization owner without a membership lookup', async () => {
      await expect(
        service.canUserReadEntity(
          user,
          organization({ id: 'org_other', userId: 'user_1' }),
        ),
      ).resolves.toBe(true);
      expect(membersService.findOne).not.toHaveBeenCalled();
    });

    it('allows an active member and denies a non-member', async () => {
      const otherOrganization = organization({
        id: 'org_other',
        userId: 'user_other',
      });
      membersService.findOne.mockResolvedValueOnce({ id: 'member_1' });
      await expect(
        service.canUserReadEntity(user, otherOrganization),
      ).resolves.toBe(true);

      membersService.findOne.mockResolvedValueOnce(null);
      await expect(
        service.canUserReadEntity(user, otherOrganization),
      ).resolves.toBe(false);
      expect(membersService.findOne).toHaveBeenLastCalledWith({
        isActive: true,
        organizationId: 'org_other',
        userId: 'user_1',
      });
    });

    it('allows a superadmin without exposing membership state', async () => {
      await expect(
        service.canUserReadEntity(
          { ...user, isSuperAdmin: true },
          organization({ id: 'org_other', userId: 'user_other' }),
        ),
      ).resolves.toBe(true);
      expect(membersService.findOne).not.toHaveBeenCalled();
    });
  });

  describe('createOrganization', () => {
    it('provisions an unsubscribed platform superadmin beyond the free organization limit', async () => {
      organizationsService.count.mockResolvedValue(SINGLE_ORGANIZATION_LIMIT);

      await expect(
        service.createOrganization(
          { label: 'Second Org' },
          {
            ...user,
            isSuperAdmin: true,
            stripeSubscriptionStatus: '',
            subscriptionTier: SubscriptionTier.FREE,
          },
        ),
      ).resolves.toEqual({
        brand: { id: 'brand_new', label: 'New Org' },
        organization: { id: 'org_new', label: 'New Org', slug: 'new-org' },
      });
      expect(organizationsService.count).not.toHaveBeenCalled();
      expect(organizationsService.create).toHaveBeenCalledWith({
        isSelected: false,
        label: 'Second Org',
        slug: 'new-org',
        userId: 'user_1',
      });
      expect(membersService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: 'org_new',
          roleId: 'role_owner',
          roleKey: 'owner',
          userId: 'user_1',
        }),
      );
      expect(billingAccountsService.ensureForOrganization).toHaveBeenCalledWith(
        expect.objectContaining({
          isSeparateAccount: true,
          organizationId: 'org_new',
          planTier: SubscriptionTier.FREE,
          userId: 'user_1',
        }),
      );
      expect(userAccessCacheService.invalidateAll).toHaveBeenCalledWith(
        'user_1',
      );
    });

    it('creates owner when neither privileged role exists and links billing after membership', async () => {
      rolesService.findOne.mockResolvedValue(null);
      rolesService.create.mockResolvedValue({ id: 'new_owner', key: 'owner' });
      await service.createOrganization({ label: 'New Org' }, user);
      expect(rolesService.create).toHaveBeenCalledWith({
        key: 'owner',
        label: 'Owner',
      });
      expect(membersService.create).toHaveBeenCalledWith(
        expect.objectContaining({ roleId: 'new_owner', roleKey: 'owner' }),
      );
      expect(membersService.create.mock.invocationCallOrder[0]).toBeLessThan(
        billingAccountsService.ensureForOrganization.mock
          .invocationCallOrder[0],
      );
    });

    it('prefers owner when the role catalog includes admin', async () => {
      await service.createOrganization({ label: 'New Org' }, user);
      expect(rolesService.findOne).toHaveBeenCalledWith({ key: 'owner' });
      expect(rolesService.findOne).not.toHaveBeenCalledWith({ key: 'admin' });
      expect(membersService.create).toHaveBeenCalledWith(
        expect.objectContaining({ roleKey: 'owner' }),
      );
    });

    it('enforces the cloud plan organization limit', async () => {
      organizationsService.count.mockResolvedValue(SINGLE_ORGANIZATION_LIMIT);

      await expect(
        service.createOrganization({ label: 'Second Org' }, user),
      ).rejects.toMatchObject({
        response: {
          code: 'PLAN_LIMIT_EXCEEDED',
          meta: {
            currentCount: SINGLE_ORGANIZATION_LIMIT,
            limit: SINGLE_ORGANIZATION_LIMIT,
            resource: 'organizations',
            upgradeTier: SubscriptionTier.TEAM,
          },
        },
        status: HttpStatus.FORBIDDEN,
      });
      expect(organizationsService.create).not.toHaveBeenCalled();
    });

    describe('persisted organization state', () => {
      interface StoredOrganization {
        id: string;
        isDeleted: boolean;
        userId: string;
      }
      interface StoredMember {
        id: string;
        isDeleted: boolean;
      }
      let organizations: StoredOrganization[];
      let members: StoredMember[];
      const drain = () => new Promise((resolve) => setImmediate(resolve));
      const liveOrganizations = () =>
        organizations.filter((organization) => !organization.isDeleted);

      beforeEach(() => {
        organizations = [];
        members = [];
        organizationsService.count.mockImplementation(async () => {
          await drain();
          return liveOrganizations().length;
        });
        organizationsService.create.mockImplementation(
          async (data: { userId: string }) => {
            await drain();
            const stored = {
              id: `org_${organizations.length + 1}`,
              isDeleted: false,
              userId: data.userId,
            };
            organizations.push(stored);
            return { ...stored, label: 'New Org', slug: 'new-org' };
          },
        );
        organizationsService.remove.mockImplementation(async (id: string) => {
          const stored = organizations.find((row) => row.id === id);
          if (stored) stored.isDeleted = true;
          return stored ?? null;
        });
        membersService.create.mockImplementation(async () => {
          const stored = {
            id: `member_${members.length + 1}`,
            isDeleted: false,
          };
          members.push(stored);
          return stored;
        });
        membersService.remove.mockImplementation(async (id: string) => {
          const stored = members.find((row) => row.id === id);
          if (stored) stored.isDeleted = true;
          return stored ?? null;
        });
      });

      it('lets exactly one of two concurrent creates at the limit boundary through', async () => {
        const results = await Promise.allSettled([
          service.createOrganization({ label: 'Org A' }, user),
          service.createOrganization({ label: 'Org B' }, user),
        ]);

        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        expect(liveOrganizations()).toHaveLength(SINGLE_ORGANIZATION_LIMIT);
      });

      it('accepts a create again once the previous one finished and was refused by the limit', async () => {
        await service.createOrganization({ label: 'Org A' }, user);

        await expect(
          service.createOrganization({ label: 'Org B' }, user),
        ).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
        expect(liveOrganizations()).toHaveLength(1);
        expect(claims.size).toBe(0);
      });

      it('leaves no live organization or membership when a late step fails', async () => {
        billingAccountsService.ensureForOrganization.mockRejectedValueOnce(
          new Error('billing unavailable'),
        );

        await expect(
          service.createOrganization({ label: 'Org A' }, user),
        ).rejects.toThrow('billing unavailable');

        expect(organizations).toHaveLength(1);
        expect(liveOrganizations()).toHaveLength(0);
        expect(members.filter((member) => !member.isDeleted)).toHaveLength(0);
        expect(eventEmitter.emit).not.toHaveBeenCalled();
        expect(claims.size).toBe(0);

        // The failed attempt no longer counts against the plan limit.
        await expect(
          service.createOrganization({ label: 'Org A' }, user),
        ).resolves.toMatchObject({ organization: { id: 'org_2' } });
        expect(liveOrganizations()).toHaveLength(1);
      });

      it('still creates the organization when the cache is unavailable', async () => {
        cacheOutage = true;

        await service.createOrganization({ label: 'Org A' }, user);

        expect(liveOrganizations()).toHaveLength(1);
      });
    });

    it.each([
      ['self-hosted', false, false],
      ['superadmin', true, true],
    ])(
      'bypasses the cloud limit for %s provisioning',
      async (_case, cloud, admin) => {
        mockCloudMode = cloud;
        organizationsService.count.mockResolvedValue(SINGLE_ORGANIZATION_LIMIT);

        await service.createOrganization(
          { label: 'New Org' },
          { ...user, isSuperAdmin: admin },
        );

        expect(organizationsService.count).not.toHaveBeenCalled();
        expect(organizationsService.create).toHaveBeenCalledOnce();
      },
    );

    it('falls back from owner to admin role and provisions the full default workspace', async () => {
      rolesService.findOne.mockImplementation(async ({ key }) =>
        key === 'owner' ? null : { id: 'role_admin', key: 'admin' },
      );

      await expect(
        service.createOrganization(
          { description: 'Description', label: '  New Org  ' },
          user,
        ),
      ).resolves.toEqual({
        brand: { id: 'brand_new', label: 'New Org' },
        organization: { id: 'org_new', label: 'New Org', slug: 'new-org' },
      });
      expect(rolesService.findOne).toHaveBeenNthCalledWith(1, { key: 'owner' });
      expect(rolesService.findOne).toHaveBeenNthCalledWith(2, { key: 'admin' });
      expect(
        organizationSettingsService.ensureForOrganization,
      ).toHaveBeenCalledWith('org_new');
      expect(brandsService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          description: 'Description',
          label: 'New Org',
          organizationId: 'org_new',
          userId: 'user_1',
        }),
      );
      expect(membersService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          currentBrandId: 'brand_new',
          organizationId: 'org_new',
          roleId: 'role_admin',
          roleKey: 'admin',
          userId: 'user_1',
        }),
      );
      expect(usersService.patch).toHaveBeenCalledWith('user_1', {
        lastUsedOrganizationId: 'org_new',
      });
      expect(billingAccountsService.ensureForOrganization).toHaveBeenCalledWith(
        expect.objectContaining({ isSeparateAccount: false }),
      );
      expect(userAccessCacheService.invalidateAll).toHaveBeenCalledWith(
        'user_1',
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith('organization.created', {
        brandId: 'brand_new',
        organizationId: 'org_new',
        userId: 'user_1',
      });
    });

    it('creates the default brand without placeholder copy when no description is given', async () => {
      await service.createOrganization({ label: 'New Org' }, user);

      const brandInput = brandsService.create.mock.calls[0]?.[0] as Record<
        string,
        unknown
      >;
      expect(brandInput.description).toBeUndefined();
    });

    it('passes the typed website to the brand scan through the created event', async () => {
      await service.createOrganization(
        { label: 'New Org', websiteUrl: '  acme.com  ' },
        user,
      );

      expect(eventEmitter.emit).toHaveBeenCalledWith('organization.created', {
        brandId: 'brand_new',
        organizationId: 'org_new',
        userId: 'user_1',
        websiteUrl: 'acme.com',
      });
    });
  });

  describe('switchOrganization', () => {
    it('denies a non-member without probing brands or organizations', async () => {
      membersService.findOne.mockResolvedValue(null);

      const error = await service
        .switchOrganization('org_other', user)
        .catch((thrown: unknown) => thrown);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.FORBIDDEN);
      expect(brandsService.findOne).not.toHaveBeenCalled();
      expect(organizationsService.findOne).not.toHaveBeenCalled();
    });

    it('falls back from the last-used brand and persists both pointers before invalidating access', async () => {
      membersService.findOne.mockResolvedValue({
        id: 'member_1',
        currentBrandId: 'brand_stale',
      });
      brandsService.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'brand_live', label: 'Live Brand' });
      organizationsService.findOne.mockResolvedValue({
        id: 'org_other',
        label: 'Other Org',
      });

      await expect(
        service.switchOrganization('org_other', user),
      ).resolves.toEqual({
        brand: { id: 'brand_live', label: 'Live Brand' },
        organization: { id: 'org_other', label: 'Other Org' },
      });
      expect(brandsService.findOne).toHaveBeenNthCalledWith(1, {
        id: 'brand_stale',
        organizationId: 'org_other',
      });
      expect(brandsService.findOne).toHaveBeenNthCalledWith(2, {
        organizationId: 'org_other',
      });
      expect(usersService.patch).toHaveBeenCalledWith('user_1', {
        lastUsedOrganizationId: 'org_other',
      });
      expect(membersService.setCurrentBrand).toHaveBeenCalledWith(
        {
          isActive: true,
          isDeleted: false,
          organizationId: 'org_other',
          userId: 'user_1',
        },
        'brand_live',
      );
      expect(userAccessCacheService.invalidateAll).toHaveBeenCalledWith(
        'user_1',
      );
      expect(usersService.patch.mock.invocationCallOrder[0]).toBeLessThan(
        userAccessCacheService.invalidateAll.mock.invocationCallOrder[0],
      );
      expect(
        membersService.setCurrentBrand.mock.invocationCallOrder[0],
      ).toBeLessThan(
        userAccessCacheService.invalidateAll.mock.invocationCallOrder[0],
      );
    });
  });
});
