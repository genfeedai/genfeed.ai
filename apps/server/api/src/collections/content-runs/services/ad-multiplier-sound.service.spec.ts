import { AdMultiplierSoundService } from '@api/collections/content-runs/services/ad-multiplier-sound.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { ConfigService } from '@libs/config/config.service';
import { describe, expect, it, vi } from 'vitest';

type Where = {
  brandId?: string;
  category?: { in: string[] };
  id: string;
  organizationId?: string;
};

function setup() {
  const row = (id: string, extra = {}) => ({
    brandId: 'brand-1',
    category: 'VIDEO',
    id,
    metadataId: `metadata-${id}`,
    organizationId: 'org-1',
    s3Key: `ingredients/videos/${id}`,
    ...extra,
  });
  const rows = [
    row('edit'),
    row('original', {
      category: 'AVATAR',
      s3Key: 'ingredients/avatars/original',
    }),
    row('photo', { category: 'IMAGE' }),
    row('other-brand', { brandId: 'brand-2' }),
    row('other-org', { organizationId: 'org-2' }),
  ];
  const metadata = new Map<string, { hasAudio?: boolean }>();
  const isMatch = (where: Where) => (candidate: (typeof rows)[number]) =>
    candidate.id === where.id &&
    candidate.brandId === where.brandId &&
    candidate.organizationId === where.organizationId;
  const audioOverlay = vi.fn(async ({ outputKey }: { outputKey: string }) => ({
    s3Key: `ingredients/videos/${outputKey}`,
  }));
  const service = new AdMultiplierSoundService(
    {
      ingredient: {
        findFirst: async ({ where }: { where: Where }) =>
          rows.find(
            (candidate) =>
              isMatch(where)(candidate) &&
              where.category?.in.includes(candidate.category),
          ) ?? null,
        updateMany: async ({
          data,
          where,
        }: {
          data: { s3Key: string };
          where: Where;
        }) => {
          for (const match of rows.filter(isMatch(where)))
            match.s3Key = data.s3Key;
        },
      },
      metadata: {
        updateMany: async ({
          data,
          where,
        }: {
          data: { hasAudio: boolean };
          where: { id: string };
        }) => {
          metadata.set(where.id, data);
        },
      },
    } as unknown as PrismaService,
    {
      audioOverlay,
      extractMetadataFromUrl: async (url: string) => ({
        hasAudio: url.includes('original'),
      }),
      getPresignedDownloadUrlForObjectKey: async (key: string) =>
        `https://storage.test/${key}`,
    } as unknown as FilesClientService,
    {} as AuthorizedMediaUrlService,
    { isAuthorizedMediaDeliveryEnabled: false } as unknown as ConfigService,
  );
  return { audioOverlay, metadata, rows, service };
}

describe('AdMultiplierSoundService', () => {
  it('puts the original sound on the edit and keeps the same Library asset', async () => {
    const { audioOverlay, metadata, rows, service } = setup();

    await service.restore('org-1', 'brand-1', 'original', 'edit');

    expect(audioOverlay).toHaveBeenCalledWith({
      audioUrl: 'https://storage.test/ingredients/avatars/original',
      mixMode: 'replace',
      outputKey: 'edit',
      videoUrl: 'https://storage.test/ingredients/videos/edit',
    });
    expect(rows.find(({ id }) => id === 'edit')?.s3Key).toBe(
      'ingredients/videos/edit',
    );
    expect(metadata.get('metadata-edit')).toEqual({ hasAudio: true });
  });

  it('reads from the file whether a video has sound', async () => {
    const { service } = setup();

    await expect(
      service.hasSound('org-1', 'brand-1', 'original'),
    ).resolves.toBe(true);
    await expect(service.hasSound('org-1', 'brand-1', 'edit')).resolves.toBe(
      false,
    );
  });

  it.each(['photo', 'other-brand', 'other-org', 'missing'])(
    'refuses %s on either side without touching a file',
    async (id) => {
      const { audioOverlay, service } = setup();

      await expect(
        service.restore('org-1', 'brand-1', id, 'edit'),
      ).rejects.toThrow('not found');
      await expect(
        service.restore('org-1', 'brand-1', 'original', id),
      ).rejects.toThrow('not found');
      expect(audioOverlay).not.toHaveBeenCalled();
    },
  );
});
