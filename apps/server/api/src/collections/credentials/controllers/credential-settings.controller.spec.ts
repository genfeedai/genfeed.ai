import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { RolesGuardRequest } from '@api/helpers/guards/roles/roles.guard';
import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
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

function requestFor(user: AuthenticatedUser) {
  return { user } as unknown as Request & RolesGuardRequest;
}

describe('CredentialSettingsController', () => {
  /** Channels removed, and the post filters the preview counted with. */
  let removed: string[];
  let lookups: Array<Record<string, unknown>>;
  let storedChannel: Record<string, unknown> | null;
  let postFilters: Array<Record<string, unknown>>;
  let controller: CredentialSettingsController;
  const roles = { assertRoles: vi.fn() };
  const user = makeUser();
  const request = requestFor(user);

  beforeEach(() => {
    vi.resetAllMocks();
    removed = [];
    lookups = [];
    postFilters = [];
    storedChannel = {
      brandId: 'brand-1',
      externalHandle: 'acme',
      id: 'cred-1',
      organizationId: 'org-1',
      platform: 'instagram',
    };
    roles.assertRoles.mockResolvedValue(true);
    helpers.verifyBrandAccess.mockResolvedValue({ id: 'brand-1' });
    const credentialsService = {
      findOneSelect: async (where: Record<string, unknown>) => {
        lookups.push(where);
        return storedChannel;
      },
      remove: async (id: string) => {
        removed.push(id);
        return { id };
      },
    };
    const prisma = {
      post: {
        count: async ({ where }: { where: Record<string, unknown> }) => {
          postFilters.push(where);
          return 2;
        },
        findMany: async () => [
          { id: 'p1', label: 'Launch', scheduledDate: new Date('2026-12-05') },
        ],
      },
    };
    controller = new CredentialSettingsController(
      credentialsService as never,
      {} as never,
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
    expect(postFilters).toEqual([
      expect.objectContaining({
        credentialId: 'cred-1',
        isDeleted: false,
        organizationId: 'org-1',
      }),
    ]);
    expect(removed).toEqual([]);
  });

  it('disconnects the channel for an owner or admin', async () => {
    const result = await controller.disconnect(request, user, 'cred-1');

    expect(result).toEqual({ data: { disconnected: true, id: 'cred-1' } });
    expect(removed).toEqual(['cred-1']);
  });

  it('refuses a member without the role and touches nothing', async () => {
    roles.assertRoles.mockRejectedValue(new ForbiddenException());

    await expect(
      controller.disconnect(request, user, 'cred-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      controller.previewDisconnect(request, user, 'cred-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(lookups).toEqual([]);
    expect(removed).toEqual([]);
  });

  it('answers 404 for a channel of another organization', async () => {
    storedChannel = null;

    await expect(
      controller.disconnect(request, user, 'cred-other'),
    ).rejects.toMatchObject({ status: 404 });

    expect(lookups).toEqual([{ id: 'cred-other', organizationId: 'org-1' }]);
    expect(removed).toEqual([]);
  });

  it('refuses a channel whose brand the connection cannot see', async () => {
    helpers.verifyBrandAccess.mockRejectedValue(new ForbiddenException());

    await expect(
      controller.disconnect(request, user, 'cred-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(removed).toEqual([]);
  });

  it('hides a channel that belongs to no brand from a brand-limited connection', async () => {
    storedChannel = { brandId: null, id: 'cred-1', organizationId: 'org-1' };
    const limited = makeUser({ allowedBrandIds: ['brand-1'] });

    await expect(
      controller.disconnect(requestFor(limited), limited, 'cred-1'),
    ).rejects.toMatchObject({ status: 404 });

    expect(removed).toEqual([]);
  });

  it.each(OUTSIDE_CALLERS)(
    'leaves a YouTube channel connected for %s',
    async (_name, caller) => {
      storedChannel = { ...storedChannel, platform: 'youtube' };
      await runWithActionOrigin(caller, async () => {
        await expect(
          controller.previewDisconnect(request, user, 'cred-1'),
        ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
        await expect(
          controller.disconnect(request, user, 'cred-1'),
        ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
      });
      expect(removed).toEqual([]);
    },
  );

  it.each(IN_APP_CALLERS)(
    'disconnects a YouTube channel for %s',
    async (_name, caller) => {
      storedChannel = { ...storedChannel, platform: 'youtube' };
      await runWithActionOrigin(caller, () =>
        controller.disconnect(request, user, 'cred-1'),
      );
      expect(removed).toEqual(['cred-1']);
    },
  );
});
