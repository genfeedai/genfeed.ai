import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { type BrandDocument } from '@api/collections/brands/schemas/brand.schema';
import type { BrandsService } from '@api/collections/brands/services/brands.service';
import { brandAccessFixture } from '@api/shared/testing/brand-access.fixture';
import { findStoredBrand } from '@api/shared/testing/brand-store.fixture';
import { HttpStatus } from '@nestjs/common';

import {
  verifyBrandAccess,
  verifyBrandSlugAccess,
} from './brand-access.helpers';

describe('verifyBrandAccess', () => {
  const user: User = {
    brandId: 'brand-1',
    id: 'user-legacy',
    organizationId: 'organization-1',
    userId: 'user-1',
  };

  // The access helper only observes identity fields from the persisted row.
  const brand = {
    id: 'brand-1',
    organizationId: 'organization-1',
    userId: 'user-1',
  } as BrandDocument;

  function createBrandsService(stored: BrandDocument[] = []) {
    return {
      brandAccessService: brandAccessFixture(),
      findOne: vi.fn<BrandsService['findOne']>((where) =>
        findStoredBrand(stored, where),
      ),
    };
  }

  const notFound = {
    response: expect.objectContaining({
      detail: "Brand with identifier 'brand-1' not found",
    }),
    status: HttpStatus.NOT_FOUND,
  };

  it('resolves the brand inside the session organization', async () => {
    await expect(
      verifyBrandAccess(createBrandsService([brand]), 'brand-1', user),
    ).resolves.toBe(brand);
  });

  it('does not reach a deleted brand', async () => {
    const deleted = { ...brand, isDeleted: true } as BrandDocument;

    await expect(
      verifyBrandAccess(createBrandsService([deleted]), 'brand-1', user),
    ).rejects.toMatchObject(notFound);
  });

  it('lets a teammate reach a brand another member created in the session organization', async () => {
    const teammateBrand = { ...brand, userId: 'user-2' } as BrandDocument;

    await expect(
      verifyBrandAccess(createBrandsService([teammateBrand]), 'brand-1', user),
    ).resolves.toBe(teammateBrand);
  });

  it('does not reach a brand the caller created in another organization', async () => {
    const foreignBrand = {
      ...brand,
      organizationId: 'organization-2',
    } as BrandDocument;

    await expect(
      verifyBrandAccess(createBrandsService([foreignBrand]), 'brand-1', user),
    ).rejects.toMatchObject(notFound);
  });

  it('returns 404 rather than 403 on a member miss', async () => {
    const brandsService = createBrandsService();

    await expect(
      verifyBrandAccess(brandsService, 'brand-1', user),
    ).rejects.toMatchObject(notFound);
  });

  it('returns 404 on a superadmin miss', async () => {
    const brandsService = createBrandsService();
    const superadmin: User = { ...user, isSuperAdmin: true };

    await expect(
      verifyBrandAccess(brandsService, 'brand-1', superadmin),
    ).rejects.toMatchObject(notFound);
  });

  it('fails closed without a session organization', async () => {
    const brandsService = createBrandsService([brand]);
    const orphan = { ...user, organizationId: '' } as User;

    await expect(
      verifyBrandAccess(brandsService, 'brand-1', orphan),
    ).rejects.toMatchObject(notFound);
    expect(brandsService.findOne).not.toHaveBeenCalled();
  });
});

describe('explicit selected brand data scope', () => {
  const user: User = {
    id: 'actor',
    userId: 'actor',
    organizationId: 'original-org',
    brandId: 'original-brand',
    isSuperAdmin: true,
  };
  const scope = {
    organizationId: 'selected-org',
    isOrganizationOverride: true,
  };
  it('finds a brand of another organization only through an explicit read scope', async () => {
    const selected = {
      id: 'selected-brand',
      organizationId: 'selected-org',
      slug: 'selected',
    } as BrandDocument;
    const find = (where: object) => findStoredBrand([selected], where);
    const service = {
      brandAccessService: brandAccessFixture(),
      findOne: vi.fn<BrandsService['findOne']>(find),
      findOneBySlug: vi.fn<BrandsService['findOneBySlug']>(find),
    };
    await expect(
      verifyBrandAccess(service, 'selected-brand', user, scope),
    ).resolves.toBe(selected);
    await expect(
      verifyBrandSlugAccess(service, 'selected', user, scope),
    ).resolves.toBe(selected);
    await expect(
      verifyBrandAccess(service, 'selected-brand', user),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      verifyBrandSlugAccess(service, 'selected', user),
    ).rejects.toMatchObject({ status: 404 });
    expect(user.organizationId).toBe('original-org');
  });
});
