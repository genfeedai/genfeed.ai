import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { RolesGuardRequest } from '@api/helpers/guards/roles/roles.guard';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const helpers = vi.hoisted(() => ({
  assertBrandHandleAvailable: vi.fn(),
  verifyBrandAccess: vi.fn(),
}));
vi.mock(
  '@api/collections/brands/controllers/brand-access.helpers',
  () => helpers,
);
vi.mock('@api/helpers/utils/response/response.util', () => ({
  serializeSingle: vi.fn((_req, _serializer, data) => data),
}));

import { BrandSettingsController } from '@api/collections/brands/controllers/brand-settings.controller';

const user = {
  isApiKey: true,
  organizationId: 'org-1',
  scopes: ['brand-settings:write'],
  userId: 'user-1',
} as unknown as AuthenticatedUser;
const request = { user } as unknown as RolesGuardRequest & {
  headers: Record<string, string>;
};

describe('BrandSettingsController', () => {
  const brandsService = {
    patch: vi.fn(),
    removeInOrganization: vi.fn(),
  };
  const roles = { assertRoles: vi.fn() };
  let controller: BrandSettingsController;

  beforeEach(() => {
    vi.resetAllMocks();
    roles.assertRoles.mockResolvedValue(true);
    helpers.verifyBrandAccess.mockResolvedValue({
      id: 'brand-1',
      organizationId: 'org-1',
    });
    brandsService.patch.mockResolvedValue({ id: 'brand-1', slug: 'new' });
    brandsService.removeInOrganization.mockResolvedValue({ id: 'brand-1' });
    controller = new BrandSettingsController(
      brandsService as never,
      roles as never,
    );
  });

  it('changes the brand and returns it for an owner or admin', async () => {
    const result = await controller.update(request, user, 'brand-1', {
      description: 'New',
      slug: 'new',
    });

    expect(helpers.assertBrandHandleAvailable).toHaveBeenCalledWith(
      brandsService,
      expect.objectContaining({ brandId: 'brand-1', slug: 'new' }),
    );
    expect(brandsService.patch).toHaveBeenCalledWith('brand-1', {
      description: 'New',
      slug: 'new',
    });
    expect(result).toEqual({ id: 'brand-1', slug: 'new' });
  });

  it('refuses a member without the role and changes nothing', async () => {
    roles.assertRoles.mockRejectedValue(new ForbiddenException());

    await expect(
      controller.update(request, user, 'brand-1', { description: 'New' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      controller.remove(request, user, 'brand-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(helpers.verifyBrandAccess).not.toHaveBeenCalled();
    expect(brandsService.patch).not.toHaveBeenCalled();
    expect(brandsService.removeInOrganization).not.toHaveBeenCalled();
  });

  it('refuses a brand outside the grant without reading or changing it', async () => {
    helpers.verifyBrandAccess.mockRejectedValue(new NotFoundException());

    await expect(
      controller.update(request, user, 'brand-2', { description: 'New' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      controller.remove(request, user, 'brand-2'),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(brandsService.patch).not.toHaveBeenCalled();
    expect(brandsService.removeInOrganization).not.toHaveBeenCalled();
  });

  it('does not change a brand whose new handle is taken', async () => {
    helpers.assertBrandHandleAvailable.mockRejectedValue(new Error('taken'));

    await expect(
      controller.update(request, user, 'brand-1', { slug: 'taken' }),
    ).rejects.toThrow('taken');

    expect(brandsService.patch).not.toHaveBeenCalled();
  });

  it('deletes inside the brand organization, not one taken from the request', async () => {
    await controller.remove(request, user, 'brand-1');

    expect(brandsService.removeInOrganization).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
    );
  });

  it('checks the role before it looks the brand up', async () => {
    const order: string[] = [];
    roles.assertRoles.mockImplementation(async () => {
      order.push('role');
      return true;
    });
    helpers.verifyBrandAccess.mockImplementation(async () => {
      order.push('brand');
      return { id: 'brand-1', organizationId: 'org-1' };
    });

    await controller.remove(request, user, 'brand-1');

    expect(order).toEqual(['role', 'brand']);
  });
});
