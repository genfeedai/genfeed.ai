import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { RolesGuardRequest } from '@api/helpers/guards/roles/roles.guard';
import { ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const helpers = vi.hoisted(() => ({ verifyBrandAccess: vi.fn() }));
vi.mock(
  '@api/collections/brands/controllers/brand-access.helpers',
  () => helpers,
);

import { CredentialSettingsController } from '@api/collections/credentials/controllers/credential-settings.controller';

function makeUser(extra: Partial<AuthenticatedUser> = {}) {
  return {
    isApiKey: true,
    organizationId: 'org-1',
    scopes: ['brand-settings:write'],
    userId: 'user-1',
    ...extra,
  } as unknown as AuthenticatedUser;
}

describe('CredentialSettingsController', () => {
  const credentialsService = { findOneSelect: vi.fn(), remove: vi.fn() };
  const prisma = { post: { count: vi.fn(), findMany: vi.fn() } };
  const roles = { assertRoles: vi.fn() };
  const user = makeUser();
  const request = { user } as unknown as RolesGuardRequest & {
    headers: Record<string, string>;
  };
  let controller: CredentialSettingsController;

  beforeEach(() => {
    vi.resetAllMocks();
    roles.assertRoles.mockResolvedValue(true);
    helpers.verifyBrandAccess.mockResolvedValue({ id: 'brand-1' });
    credentialsService.findOneSelect.mockResolvedValue({
      brandId: 'brand-1',
      externalHandle: 'acme',
      id: 'cred-1',
      organizationId: 'org-1',
      platform: 'instagram',
    });
    credentialsService.remove.mockResolvedValue({ id: 'cred-1' });
    prisma.post.count.mockResolvedValue(2);
    prisma.post.findMany.mockResolvedValue([
      { id: 'p1', label: 'Launch', scheduledDate: new Date('2026-12-05') },
    ]);
    controller = new CredentialSettingsController(
      credentialsService as never,
      { brandAccessService: {} } as never,
      prisma as never,
      roles as never,
    );
  });

  it('previews the scheduled posts a disconnect would strand, without a token', async () => {
    const result = await controller.previewDisconnect(request, user, 'cred-1');

    expect(result.data).toEqual({
      channel: {
        brandId: 'brand-1',
        handle: 'acme',
        id: 'cred-1',
        platform: 'instagram',
      },
      scheduledPosts: [
        { id: 'p1', label: 'Launch', scheduledDate: new Date('2026-12-05') },
      ],
      scheduledPostsTotal: 2,
    });
    expect(prisma.post.count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        credentialId: 'cred-1',
        isDeleted: false,
        organizationId: 'org-1',
      }),
    });
    expect(credentialsService.remove).not.toHaveBeenCalled();
  });

  it('disconnects the channel for an owner or admin', async () => {
    const result = await controller.disconnect(request, user, 'cred-1');

    expect(credentialsService.remove).toHaveBeenCalledWith('cred-1');
    expect(result).toEqual({ data: { disconnected: true, id: 'cred-1' } });
  });

  it('refuses a member without the role and touches nothing', async () => {
    roles.assertRoles.mockRejectedValue(new ForbiddenException());

    await expect(
      controller.disconnect(request, user, 'cred-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      controller.previewDisconnect(request, user, 'cred-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(credentialsService.findOneSelect).not.toHaveBeenCalled();
    expect(credentialsService.remove).not.toHaveBeenCalled();
  });

  it('answers 404 for a channel of another organization', async () => {
    credentialsService.findOneSelect.mockResolvedValue(null);

    await expect(
      controller.disconnect(request, user, 'cred-other'),
    ).rejects.toMatchObject({ status: 404 });

    expect(credentialsService.findOneSelect).toHaveBeenCalledWith(
      { id: 'cred-other', organizationId: 'org-1' },
      expect.any(Object),
    );
    expect(credentialsService.remove).not.toHaveBeenCalled();
  });

  it('refuses a channel whose brand the connection cannot see', async () => {
    helpers.verifyBrandAccess.mockRejectedValue(new ForbiddenException());

    await expect(
      controller.disconnect(request, user, 'cred-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(credentialsService.remove).not.toHaveBeenCalled();
  });

  it('hides a channel that belongs to no brand from a brand-limited connection', async () => {
    credentialsService.findOneSelect.mockResolvedValue({
      brandId: null,
      id: 'cred-1',
      organizationId: 'org-1',
    });
    const limited = makeUser({ allowedBrandIds: ['brand-1'] });

    await expect(
      controller.disconnect({ user: limited } as never, limited, 'cred-1'),
    ).rejects.toMatchObject({ status: 404 });

    expect(credentialsService.remove).not.toHaveBeenCalled();
  });
});
