import { BrandLogoColorsService } from '@api/collections/brands/services/brand-logo-colors.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { fakeFilesClient } from '@api/services/files-microservice/client/image-process.fixture';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { UnprocessableEntityException } from '@nestjs/common';
import sharp from 'sharp';

const { objects } = vi.hoisted(() => ({ objects: new Map<string, Buffer>() }));
vi.mock('@genfeedai/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/storage')>()),
  createStorageProvider: () => ({
    readBytes: async (key: string) => {
      const bytes = objects.get(key);
      if (!bytes) throw new Error('missing');
      return bytes;
    },
  }),
}));

const prisma = {
  asset: {
    findFirst: async () => ({ cloudObjectKey: 'logos/logo-1', id: 'logo-1' }),
  },
} as unknown as PrismaService;

function serviceWith(files: Pick<FilesClientService, 'processImage'>) {
  return new BrandLogoColorsService(prisma, files as FilesClientService);
}

describe('BrandLogoColorsService', () => {
  beforeEach(() => objects.clear());

  it('reads colors from a logo the files service can open', async () => {
    objects.set(
      'logos/logo-1',
      await sharp({
        create: {
          background: '#0a84ff',
          channels: 3,
          height: 8,
          width: 8,
        },
      })
        .png()
        .toBuffer(),
    );
    const colors = await serviceWith(fakeFilesClient).fromPrimaryLogo(
      'brand-1',
      'org-1',
    );
    expect(colors.length).toBeGreaterThan(0);
  });

  it('reports a file the files service cannot read as an unreadable logo', async () => {
    objects.set('logos/logo-1', Buffer.from('not an image'));
    await expect(
      serviceWith(fakeFilesClient).fromPrimaryLogo('brand-1', 'org-1'),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('lets a files-service outage through instead of calling the logo unreadable', async () => {
    objects.set('logos/logo-1', Buffer.from('bytes'));
    const outage = new Error('files service unavailable');
    await expect(
      serviceWith({
        processImage: async () => {
          throw outage;
        },
      }).fromPrimaryLogo('brand-1', 'org-1'),
    ).rejects.toBe(outage);
  });
});
