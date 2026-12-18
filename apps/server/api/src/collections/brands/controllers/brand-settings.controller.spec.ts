import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { DefaultModelFieldsService } from '@api/collections/models/services/default-model-fields.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { RolesGuardRequest } from '@api/helpers/guards/roles/roles.guard';
import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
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
const request = { user } as unknown as Request & RolesGuardRequest;

describe('BrandSettingsController', () => {
  /** What the stored brand went through, in order. */
  let writes: string[];
  let order: string[];
  let controller: BrandSettingsController;
  const brandsService = {
    patch: async (id: string, changes: Record<string, unknown>) => {
      writes.push(`patch ${id} ${JSON.stringify(changes)}`);
      return { id, ...changes };
    },
    removeInOrganization: async (organizationId: string, id: string) => {
      writes.push(`remove ${organizationId} ${id}`);
      return { id };
    },
  };
  const roles = {
    assertRoles: vi.fn(async () => {
      order.push('role');
      return true;
    }),
  };

  beforeEach(() => {
    vi.resetAllMocks();
    writes = [];
    order = [];
    roles.assertRoles.mockImplementation(async () => {
      order.push('role');
      return true;
    });
    helpers.assertBrandHandleAvailable.mockResolvedValue(undefined);
    helpers.verifyBrandAccess.mockImplementation(async () => {
      order.push('brand');
      return { id: 'brand-1', organizationId: 'org-1' };
    });
    controller = new BrandSettingsController(
      brandsService as never,
      roles as never,
      new DefaultModelFieldsService({
        findAvailableModels: async () => [
          { category: 'image', key: 'provider/image' },
          { category: 'text', key: 'provider/text' },
        ],
      } as never),
    );
  });

  it('changes the brand and returns it for an owner or admin', async () => {
    const result = await controller.update(request, user, 'brand-1', {
      description: 'New',
      slug: 'new',
    });

    expect(result).toEqual({ description: 'New', id: 'brand-1', slug: 'new' });
    expect(writes).toEqual([
      'patch brand-1 {"description":"New","slug":"new"}',
    ]);
  });

  it('refuses a member without the role and changes nothing', async () => {
    roles.assertRoles.mockRejectedValue(new ForbiddenException());

    await expect(
      controller.update(request, user, 'brand-1', { description: 'New' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      controller.remove(request, user, 'brand-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(writes).toEqual([]);
    expect(order).toEqual([]);
  });

  it('refuses a brand outside the grant without changing it', async () => {
    helpers.verifyBrandAccess.mockRejectedValue(new NotFoundException('Brand'));

    await expect(
      controller.update(request, user, 'brand-2', { description: 'New' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      controller.remove(request, user, 'brand-2'),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(writes).toEqual([]);
  });

  it('does not change a brand whose new handle is taken', async () => {
    helpers.assertBrandHandleAvailable.mockRejectedValue(new Error('taken'));

    await expect(
      controller.update(request, user, 'brand-1', { slug: 'taken' }),
    ).rejects.toThrow('taken');

    expect(writes).toEqual([]);
  });

  it('saves nothing when a default model is missing or of another type', async () => {
    for (const defaultImageModel of ['provider/gone', 'provider/text']) {
      await expect(
        controller.update(request, user, 'brand-1', {
          defaultImageModel,
          description: 'New',
        }),
      ).rejects.toMatchObject({ status: 400 });
    }
    expect(writes).toEqual([]);

    await controller.update(request, user, 'brand-1', {
      defaultImageModel: 'provider/image',
    });
    expect(writes).toEqual([
      'patch brand-1 {"defaultImageModel":"provider/image"}',
    ]);
  });

  it('deletes inside the brand organization, not one taken from the request', async () => {
    await controller.remove(request, user, 'brand-1');

    expect(writes).toEqual(['remove org-1 brand-1']);
  });

  it('checks the role before it looks the brand up', async () => {
    await controller.remove(request, user, 'brand-1');

    expect(order).toEqual(['role', 'brand']);
  });
});
