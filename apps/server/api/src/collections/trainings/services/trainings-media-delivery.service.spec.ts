import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import type { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { TrainingsService } from '@api/collections/trainings/services/trainings.service';
import type { MemoryMonitorService } from '@api/helpers/memory/monitor/memory-monitor.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { IngredientCategory } from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

// The signed source URLs point at object storage, which no test can serve.
const fetched: string[] = [];
vi.mock('@libs/security/bounded-download', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@libs/security/bounded-download')>()),
  downloadBounded: async (url: string) => {
    fetched.push(url);
    return { data: Buffer.from(url) };
  },
}));

describe('Training source media delivery', () => {
  it('reads sources by canonical key and mints archive access from its actual upload identity', async () => {
    const organizationId = 'org-training';
    const sources = Array.from({ length: 10 }, (_, index) => ({
      id: `image-${index}`,
      metadata: { extension: 'jpg' },
    }));
    const sourceReads: { ids: string[]; organizationId: string }[] = [];
    const uploads: { folder: string; key: string }[] = [];
    const presignedKeys: string[] = [];
    const authorizedMedia = {
      readSources: async (organization: string, ids: string[]) => {
        sourceReads.push({ ids, organizationId: organization });
        return ids.map((id) => ({
          category: IngredientCategory.IMAGE,
          id,
          s3Key: `ingredients/images/random-${id}%2F?.jpg`,
        }));
      },
    };
    const files = {
      getPresignedDownloadUrlForObjectKey: async (key: string) => {
        presignedKeys.push(key);
        return `https://s3.example/signed/${presignedKeys.length}`;
      },
      processImage: async (input: Buffer) => ({
        outputs: [{ data: input }],
      }),
      uploadToS3: async (key: string, folder: string) => {
        uploads.push({ folder, key });
        return { s3Key: 'ingredients/trainings/actual-random-key.zip' };
      },
    };
    const silent = () => undefined;
    const unused = {};
    const service = new TrainingsService(
      unused as unknown as PlatformSettingsService,
      asPrismaService(unused),
      createMockLogger({ error: silent, log: silent, warn: silent }),
      asConfigService({
        cdnUrl: 'https://cdn.example',
        isAuthorizedMediaDeliveryEnabled: true,
      }),
      files as unknown as FilesClientService,
      unused as unknown as IngredientsService,
      unused as unknown as ModelsService,
      unused as unknown as ReplicateService,
      unused as unknown as NotificationsPublisherService,
      { checkMemory: silent } as unknown as MemoryMonitorService,
      authorizedMedia as unknown as AuthorizedMediaUrlService,
    );

    await expect(
      service.createTrainingZip('training-1', sources, organizationId),
    ).resolves.toBe('https://s3.example/signed/11');

    expect(sourceReads).toEqual([
      {
        ids: [
          'image-0',
          'image-1',
          'image-2',
          'image-3',
          'image-4',
          'image-5',
          'image-6',
          'image-7',
          'image-8',
          'image-9',
        ],
        organizationId,
      },
    ]);
    expect(presignedKeys.slice(0, 10)).toEqual(
      sources.map((source) => `ingredients/images/random-${source.id}%2F?.jpg`),
    );
    expect(fetched).toEqual(
      sources.map((_, index) => `https://s3.example/signed/${index + 1}`),
    );
    expect(uploads).toEqual([
      {
        folder: 'trainings',
        key: expect.stringMatching(/^training-1\/[a-f0-9-]{36}\.zip$/),
      },
    ]);
    expect(presignedKeys[10]).toBe(
      'ingredients/trainings/actual-random-key.zip',
    );
  });
});
