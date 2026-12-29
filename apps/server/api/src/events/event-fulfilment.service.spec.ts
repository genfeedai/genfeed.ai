import { EventFulfilmentService } from '@api/events/event-fulfilment.service';
import { findEventLookGeneration } from '@api/events/event-look-generation';
import { describe, expect, it, vi } from 'vitest';

describe('EventFulfilmentService', () => {
  it('draws a paid photo from the picture the buyer uploaded, in its own shape', async () => {
    const image = {
      attempts: 0,
      id: 'image',
      lookKey: 'christmas-card',
      position: 0,
      predictionId: null,
      status: 'pending',
    };
    const update = async ({ data }: { data: { status?: string } }) => {
      if (data.status) image.status = data.status;
      return image;
    };
    const tx = {
      eventOrder: {
        update: async () => ({}),
        updateMany: async () => ({ count: 1 }),
      },
      eventOrderImage: {
        // The order still has a photo elsewhere, so this run sends no email.
        count: async ({ where }: { where: { startedAt?: object } }) =>
          where.startedAt ? 0 : 1,
        findFirst: async () => (image.status === 'pending' ? image : null),
        update,
        updateMany: async (args: Parameters<typeof update>[0]) => {
          await update(args);
          return { count: 1 };
        },
      },
    };
    const generateImage = vi.fn(
      async (_request: { input: Record<string, unknown> }) =>
        Buffer.from('photo'),
    );
    const service = new EventFulfilmentService(
      {
        $transaction: (run: (client: typeof tx) => unknown) => run(tx),
        eventOrder: {
          findFirst: async () => ({
            id: 'order',
            slug: 'christmas',
            sourceKey: 'ingredients/images/upload.jpg',
          }),
        },
        eventOrderImage: {
          findMany: async () => [{ lookKey: image.lookKey }],
          updateMany: async () => ({ count: 0 }),
        },
      } as never,
      {
        getPresignedDownloadUrlForObjectKey: async (key: string) =>
          `https://signed.test/${key}`,
        uploadToS3: async () => ({ s3Key: 'ingredients/images/new.jpg' }),
      } as never,
      { generateImage, maxParallelOutputs: () => 1 } as never,
      {} as never,
      {} as never,
      {} as never,
      { error: vi.fn(), warn: vi.fn() } as never,
      {} as never,
    );

    await service.advance('order');

    expect(image.status).toBe('ready');
    const { input } = generateImage.mock.calls[0][0];
    expect(input).toMatchObject({
      aspect_ratio: 'match_input_image',
      image_input: ['https://signed.test/ingredients/images/upload.jpg'],
    });
    expect(input.prompt).toContain(
      findEventLookGeneration('christmas', image.lookKey)?.prompt,
    );
  });
});
