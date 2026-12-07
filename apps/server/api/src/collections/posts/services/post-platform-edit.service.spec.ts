import { PostPlatformEditService } from '@api/collections/posts/services/post-platform-edit.service';
import type { PostsService } from '@api/collections/posts/services/posts.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { MastodonService } from '@api/services/integrations/mastodon/services/mastodon.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { LoggerService } from '@libs/logger/logger.service';
import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: { decrypt: (value: string) => `plain:${value}` },
}));

interface StoredPost {
  brandId: string;
  credentialId: string | null;
  description: string;
  externalId: string | null;
  id: string;
  label: string | null;
  platform: string | null;
  targetSettings: unknown;
  url: string | null;
}

/** What the network and Genfeed each hold, so a spec reads state, not calls. */
function build(
  options: { mastodonFails?: boolean; post?: Partial<StoredPost> | null } = {},
) {
  const stored: StoredPost | null =
    options.post === null
      ? null
      : {
          brandId: 'brand-1',
          credentialId: 'cred-1',
          description: '<p>Old text</p>',
          externalId: 'status-1',
          id: 'post-1',
          label: null,
          platform: 'mastodon',
          targetSettings: {},
          url: 'https://mastodon.example/@a/1',
          ...options.post,
        };
  const network = { mastodon: 'Old text' };
  const asked: string[] = [];
  const genfeed = { description: stored?.description ?? '' };
  const prisma = {
    credential: {
      findFirst: async () => ({
        accessToken: 'secret',
        description: 'https://mastodon.example',
      }),
    },
    post: { findFirst: async () => stored },
  };
  const mastodon = {
    editStatus: async (
      instanceUrl: string,
      accessToken: string,
      statusId: string,
      status: string,
    ) => {
      asked.push(`${instanceUrl}|${accessToken}|${statusId}`);
      if (options.mastodonFails) throw new Error('401');
      network.mastodon = status;
      return {};
    },
  };
  const posts = {
    patch: async (_id: string, patch: { description?: string }) => {
      if (patch.description !== undefined) {
        genfeed.description = patch.description;
      }
    },
  };
  const service = new PostPlatformEditService(
    prisma as unknown as PrismaService,
    posts as unknown as PostsService,
    mastodon as unknown as MastodonService,
    { error: () => undefined } as unknown as LoggerService,
  );
  return { asked, genfeed, network, service };
}

const params = { organizationId: 'org-1', postId: 'post-1' };

describe('PostPlatformEditService', () => {
  it('edits the Mastodon status with the account it was published from, then stores the text', async () => {
    const { asked, genfeed, network, service } = build();

    const result = await service.editPost({
      ...params,
      description: '<p>New text</p>',
    });

    expect(asked).toEqual(['https://mastodon.example|plain:secret|status-1']);
    expect(network.mastodon).toBe('New text');
    expect(genfeed.description).toBe('<p>New text</p>');
    expect(result).toMatchObject({
      description: '<p>New text</p>',
      platform: 'mastodon',
      postId: 'post-1',
      publishedUrl: 'https://mastodon.example/@a/1',
    });
  });

  it('changes nothing in Genfeed when the network refuses', async () => {
    const { genfeed, network, service } = build({ mastodonFails: true });

    await expect(
      service.editPost({ ...params, description: 'New text' }),
    ).rejects.toBeInstanceOf(BadGatewayException);

    expect(network.mastodon).toBe('Old text');
    expect(genfeed.description).toBe('<p>Old text</p>');
  });

  it('refuses a network that offers no edit call, before anything changes', async () => {
    const { genfeed, service } = build({ post: { platform: 'twitter' } });

    await expect(
      service.editPost({ ...params, description: 'New text' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(genfeed.description).toBe('<p>Old text</p>');
  });

  it('refuses a post that is not on a network yet', async () => {
    const { service } = build({ post: { externalId: null } });

    await expect(
      service.editPost({ ...params, description: 'New text' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses text that is empty once the markup is gone', async () => {
    const { network, service } = build();

    await expect(
      service.editPost({ ...params, description: '<p>  </p>' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(network.mastodon).toBe('Old text');
  });

  it('refuses text past the network limit', async () => {
    const { network, service } = build();

    await expect(
      service.editPost({ ...params, description: 'x'.repeat(5000) }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(network.mastodon).toBe('Old text');
  });

  it('answers not found for a post outside the organization', async () => {
    const { service } = build({ post: null });

    await expect(
      service.editPost({ ...params, description: 'New text' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
