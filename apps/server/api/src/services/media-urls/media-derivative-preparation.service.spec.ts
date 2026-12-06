import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { mediaSourceIdentity } from '@api/services/media-urls/media-delivery-policy.util';
import { MediaDerivativePreparationService } from '@api/services/media-urls/media-derivative-preparation.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { MediaDeliverySource } from '@genfeedai/contracts/interfaces';
import { MEDIA_DELIVERY_QUEUE } from '@genfeedai/contracts/queue';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import * as Sentry from '@sentry/nestjs';
import {
  AxiosError,
  AxiosHeaders,
  type InternalAxiosRequestConfig,
} from 'axios';

vi.mock('axios', async (original) => original());

vi.mock('@sentry/nestjs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/nestjs')>()),
  captureException: vi.fn(),
}));

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => true,
}));

const source: MediaDeliverySource = {
  brandId: null,
  category: 'IMAGE',
  fileSize: 100,
  generationCompletedAt: null,
  id: testId('ingredient', 1),
  isPublic: false,
  metadataId: null,
  mimeType: 'image/png',
  organizationId: testId('org', 1),
  s3Key: 'ingredients/images/random-source.png',
  scope: 'USER',
  userId: testId('user', 1),
  version: 1,
};
const data = {
  organizationId: source.organizationId as string,
  ingredientId: source.id,
  sourceIdentity: mediaSourceIdentity(source),
  purpose: 'public-share' as const,
};

function filesFailure(status: number, body: unknown): AxiosError<unknown> {
  return new AxiosError(
    `Request failed with status code ${status}`,
    undefined,
    undefined,
    undefined,
    {
      config: { headers: new AxiosHeaders() },
      data: body,
      headers: {},
      status,
      statusText: 'Refused',
    },
  );
}

async function setup() {
  const prisma = {
    mediaDeliveryVariant: {
      upsert: vi
        .fn()
        .mockResolvedValue({ id: testId('variant', 1), state: 'PENDING' }),
      findFirst: vi.fn().mockResolvedValue({ state: 'PENDING' }),
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const config = {
    isAuthorizedMediaDeliveryEnabled: true,
    isAuthorizedMediaPreparationEnabled: false,
  };
  const issuer = {
    hasPublicPermission: vi.fn().mockResolvedValue(true),
    readPublicSources: vi.fn().mockResolvedValue([source]),
    readSources: vi.fn().mockResolvedValue([source]),
  };
  const files = {
    copyInS3: vi.fn().mockResolvedValue(undefined),
  };
  const queue = { add: vi.fn() };
  const module = await Test.createTestingModule({
    providers: [
      MediaDerivativePreparationService,
      { provide: ConfigService, useValue: config },
      { provide: PrismaService, useValue: prisma },
      { provide: AuthorizedMediaUrlService, useValue: issuer },
      { provide: FilesClientService, useValue: files },
      { provide: getQueueToken(MEDIA_DELIVERY_QUEUE), useValue: queue },
    ],
  }).compile();
  return {
    service: module.get(MediaDerivativePreparationService),
    prisma,
    issuer,
    files,
    queue,
    config,
  };
}

describe('protected derivative preparation', () => {
  it('does no queue or rendering work before activation', async () => {
    const { service, config, prisma, queue, files } = await setup();
    config.isAuthorizedMediaDeliveryEnabled = false;
    await service.enqueue(data.organizationId, source.id, 'public-share');
    await service.process(data);
    expect(prisma.mediaDeliveryVariant.upsert).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
    expect(files.copyInS3).not.toHaveBeenCalled();
  });
  it('supports explicit prewarming before delivery activation', async () => {
    const { service, config, queue } = await setup();
    config.isAuthorizedMediaDeliveryEnabled = false;
    config.isAuthorizedMediaPreparationEnabled = true;
    await service.enqueue(data.organizationId, source.id, 'public-share');
    expect(queue.add).toHaveBeenCalledOnce();
  });

  it('recovers a pending public variant after a failed enqueue using the same durable job identity', async () => {
    const { service, issuer, prisma, queue } = await setup();
    issuer.hasPublicPermission.mockResolvedValue(true);
    prisma.mediaDeliveryVariant.findMany.mockResolvedValue([
      {
        ingredientId: source.id,
        sourceIdentity: data.sourceIdentity,
        state: 'PENDING',
      },
    ]);
    await service.enqueuePublicMissing([source.id], 'public-share');
    expect(queue.add).toHaveBeenCalledOnce();
    prisma.mediaDeliveryVariant.findMany.mockResolvedValue([
      {
        ingredientId: source.id,
        sourceIdentity: data.sourceIdentity,
        state: 'FAILED',
      },
    ]);
    await service.enqueuePublicMissing([source.id], 'public-share');
    expect(queue.add).toHaveBeenCalledOnce();
  });

  it('reads the variants of a whole public listing in one query per organization', async () => {
    const { service, issuer, prisma, queue } = await setup();
    const second: MediaDeliverySource = {
      ...source,
      id: testId('ingredient', 2),
      s3Key: 'ingredients/images/second-source.png',
    };
    const third: MediaDeliverySource = {
      ...source,
      id: testId('ingredient', 3),
      s3Key: 'ingredients/images/third-source.png',
    };
    issuer.readPublicSources.mockResolvedValue([source, second, third]);
    prisma.mediaDeliveryVariant.findMany.mockResolvedValue([
      {
        ingredientId: source.id,
        sourceIdentity: mediaSourceIdentity(source),
        state: 'READY',
      },
      {
        ingredientId: second.id,
        sourceIdentity: mediaSourceIdentity(second),
        state: 'FAILED',
      },
    ]);

    await service.enqueuePublicMissing(
      [source.id, second.id, third.id],
      'public-share',
    );

    expect(prisma.mediaDeliveryVariant.findMany).toHaveBeenCalledOnce();
    expect(prisma.mediaDeliveryVariant.findFirst).not.toHaveBeenCalled();
    // Only the item with no variant row is queued: READY and FAILED are left.
    expect(queue.add).toHaveBeenCalledOnce();
    expect(queue.add).toHaveBeenCalledWith(
      'prepare',
      expect.objectContaining({ ingredientId: third.id }),
      expect.anything(),
    );
  });

  it('deduplicates durable source/policy identity and performs no rendering at enqueue', async () => {
    const { service, prisma, queue, files } = await setup();
    await service.enqueue(data.organizationId, source.id, 'public-share');
    expect(prisma.mediaDeliveryVariant.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          sourceIdentity: data.sourceIdentity,
          policyVersion: 2,
          purpose: 'public-share',
          sourceKey: source.s3Key,
        }),
      }),
    );
    expect(queue.add).toHaveBeenCalledWith(
      'prepare',
      data,
      expect.objectContaining({
        jobId: `media-delivery-${testId('variant', 1)}`,
      }),
    );
    expect(files.copyInS3).not.toHaveBeenCalled();
  });

  it('queues a failed preview again on request, but not within the cooldown', async () => {
    const { service, prisma, queue } = await setup();
    prisma.mediaDeliveryVariant.upsert.mockResolvedValue({
      id: testId('variant', 1),
      state: 'FAILED',
      updatedAt: new Date(Date.now() - 5_000),
    });
    await service.enqueue(data.organizationId, source.id, 'public-share');
    expect(queue.add).not.toHaveBeenCalled();

    prisma.mediaDeliveryVariant.upsert.mockResolvedValue({
      id: testId('variant', 1),
      state: 'FAILED',
      updatedAt: new Date(Date.now() - 120_000),
    });
    await service.enqueue(data.organizationId, source.id, 'public-share');
    expect(queue.add).toHaveBeenCalledOnce();
  });

  it.each(['READY', 'UNSUPPORTED'])(
    'does not enqueue, reopen or render an unchanged %s variant',
    async (state) => {
      const { service, prisma, files, queue } = await setup();
      prisma.mediaDeliveryVariant.upsert.mockResolvedValue({
        id: testId('variant', 1),
        state,
      });
      prisma.mediaDeliveryVariant.findFirst.mockResolvedValue({ state });
      await service.enqueue(data.organizationId, source.id, 'public-share');
      await service.process(data);
      await service.enqueue(data.organizationId, source.id, 'public-share');
      await service.process(data);
      expect(queue.add).not.toHaveBeenCalled();
      expect(files.copyInS3).not.toHaveBeenCalled();
      expect(prisma.mediaDeliveryVariant.updateMany).not.toHaveBeenCalled();
    },
  );

  it('allows a new source identity after an unsupported variant', async () => {
    const { service, issuer, prisma, queue } = await setup();
    prisma.mediaDeliveryVariant.upsert.mockResolvedValueOnce({
      id: testId('variant', 1),
      state: 'UNSUPPORTED',
    });
    await service.enqueue(data.organizationId, source.id, 'public-share');
    expect(queue.add).not.toHaveBeenCalled();

    const revised = { ...source, version: 2 };
    issuer.readSources.mockResolvedValue([revised]);
    await service.enqueue(data.organizationId, source.id, 'public-share');
    expect(queue.add).toHaveBeenCalledWith(
      'prepare',
      { ...data, sourceIdentity: mediaSourceIdentity(revised) },
      expect.any(Object),
    );
  });

  it.each([
    filesFailure(400, { message: 'Invalid stored object key' }),
    filesFailure(401, { message: 'Unauthorized' }),
    filesFailure(404, { message: 'Stored object not found' }),
    filesFailure(503, { message: 'Storage unavailable' }),
    new AxiosError('Connection reset', 'ECONNRESET'),
    new Error('copy failed'),
  ])('marks the variant failed and reports a copy error: %s', async (error) => {
    const { service, prisma, files } = await setup();
    files.copyInS3.mockRejectedValue(error);
    await expect(service.process(data)).rejects.toBe(error);
    expect(prisma.mediaDeliveryVariant.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: {
          failureCode: 'PREPARATION_FAILED',
          state: 'FAILED',
          storageKey: null,
        },
      }),
    );
    expect(Sentry.captureException).toHaveBeenCalledWith(
      error,
      expect.objectContaining({ tags: { queue: 'media-delivery' } }),
    );
  });

  it('copies the picture to a separate public object with no platform mark', async () => {
    const { service, prisma, files } = await setup();
    await service.process(data);
    expect(files.copyInS3).toHaveBeenCalledOnce();
    expect(files.copyInS3).toHaveBeenCalledWith(
      source.s3Key,
      `public/media/${data.organizationId}/public-share/${data.sourceIdentity}.png`,
    );
    expect(prisma.mediaDeliveryVariant.updateMany).toHaveBeenLastCalledWith({
      data: {
        failureCode: null,
        state: 'READY',
        storageKey: `public/media/${data.organizationId}/public-share/${data.sourceIdentity}.png`,
      },
      where: {
        ingredientId: source.id,
        isDeleted: false,
        organizationId: data.organizationId,
        policyVersion: 2,
        purpose: 'public-share',
        sourceIdentity: data.sourceIdentity,
      },
    });
  });

  it('keeps the original extension on the public copy', async () => {
    const { service, issuer, files } = await setup();
    const jpeg = { ...source, s3Key: 'ingredients/images/random-source.JPG' };
    issuer.readSources.mockResolvedValue([jpeg]);
    await service.process({
      ...data,
      sourceIdentity: mediaSourceIdentity(jpeg),
    });
    expect(files.copyInS3).toHaveBeenCalledWith(
      jpeg.s3Key,
      `public/media/${data.organizationId}/public-share/${mediaSourceIdentity(jpeg)}.jpg`,
    );
  });

  it('rechecks source revision/permission after delay and copies nothing for a stale source or a withdrawn permission', async () => {
    const { service, issuer, files } = await setup();
    issuer.readSources.mockResolvedValue([{ ...source, version: 2 }]);
    await service.process(data);
    expect(files.copyInS3).not.toHaveBeenCalled();
    issuer.readSources.mockResolvedValue([source]);
    issuer.hasPublicPermission.mockResolvedValue(false);
    await service.process(data);
    expect(files.copyInS3).not.toHaveBeenCalled();
  });

  it('reports the files service status and reason when a copy is refused', async () => {
    const { service, files } = await setup();
    files.copyInS3.mockRejectedValue(
      new AxiosError(
        'Request failed with status code 400',
        'ERR_BAD_REQUEST',
        undefined,
        undefined,
        {
          config: {} as InternalAxiosRequestConfig,
          data: { message: 'Source object is not a supported image' },
          headers: {},
          status: 400,
          statusText: 'Bad Request',
        },
      ),
    );
    await expect(service.process(data)).rejects.toThrow('status code 400');
    expect(Sentry.captureException).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        extra: expect.objectContaining({
          filesReason: 'Source object is not a supported image',
          filesStatus: 400,
          ingredientId: source.id,
        }),
      }),
    );
  });

  it('scopes every variant bulk write to the job organization and live rows', async () => {
    const { service, prisma, files } = await setup();
    await service.process(data);
    files.copyInS3.mockRejectedValue(new Error('copy failed'));
    await expect(service.process(data)).rejects.toThrow();
    const calls = prisma.mediaDeliveryVariant.updateMany.mock.calls;
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const [args] of calls) {
      expect(args.where).toMatchObject({
        isDeleted: false,
        organizationId: data.organizationId,
      });
    }
  });
});
