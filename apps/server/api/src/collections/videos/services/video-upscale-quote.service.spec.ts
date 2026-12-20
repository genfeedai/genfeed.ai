import type { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import { VideoUpscaleQuoteService } from '@api/collections/videos/services/video-upscale-quote.service';
import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { testId } from '@helpers/testing/test-id.helper';
import { asPrismaService } from '@libs/prisma/prisma.mock';

const organizationId = testId('org');
const videoId = testId('video');

function createService(options: { duration?: number | null; video?: boolean }) {
  const findFirst = vi.fn().mockResolvedValue(
    options.video === false
      ? null
      : {
          metadata:
            options.duration === null
              ? null
              : { duration: options.duration ?? 6 },
        },
  );
  // Prices per source second at the target frame rate, and refuses a request
  // that carries no dispatch input, as the reviewed variant rates do.
  const quoteSnapshotByKey = vi.fn(
    async (_model: string, input: ModelCreditQuoteInput) => {
      if (!input.providerInput)
        throw new Error('Variant pricing requires dispatched provider input');
      const fps = Number(input.providerInput.target_fps);
      return { credits: (input.duration ?? 0) * (fps > 30 ? 4 : 2) };
    },
  );
  const findOne = vi.fn().mockResolvedValue({ provider: 'replicate' });
  const service = new VideoUpscaleQuoteService(
    { quoteSnapshotByKey } as unknown as ModelCreditQuoteService,
    { findOne } as unknown as ModelsService,
    asPrismaService({ ingredient: { findFirst } }),
  );

  return { findFirst, quoteSnapshotByKey, service };
}

describe('VideoUpscaleQuoteService', () => {
  it('prices Topaz per second of the stored source at the target options', async () => {
    const { findFirst, service } = createService({ duration: 6 });

    await expect(
      service.quote({ organizationId }, videoId, {
        model: MODEL_KEYS.REPLICATE_TOPAZ_VIDEO_UPSCALE,
        targetFps: 30,
        targetResolution: '1080p',
      }),
    ).resolves.toBe(12);

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: videoId, organizationId }),
      }),
    );
  });

  it('quotes the ByteDance upscaler per source second with its dispatch input', async () => {
    const { service } = createService({ duration: 5 });

    await expect(
      service.quote({ organizationId }, videoId, {
        model: MODEL_KEYS.REPLICATE_BYTEDANCE_VIDEO_UPSCALER,
        targetFps: 60,
        targetResolution: '2k',
      }),
    ).resolves.toBe(20);
  });

  it.each([
    MODEL_KEYS.REPLICATE_TOPAZ_VIDEO_UPSCALE,
    MODEL_KEYS.REPLICATE_BYTEDANCE_VIDEO_UPSCALER,
  ])(
    'refuses to price a %s upscale whose source length is unknown',
    async (model) => {
      const { service } = createService({ duration: null });

      await expect(
        service.quote({ organizationId }, videoId, {
          model,
          targetFps: 30,
          targetResolution: '1080p',
        }),
      ).rejects.toThrow('source video length is unknown');
    },
  );

  it('rejects options the model does not support, as the charge does', async () => {
    const { service } = createService({});

    await expect(
      service.quote({ organizationId }, videoId, {
        model: MODEL_KEYS.REPLICATE_TOPAZ_VIDEO_UPSCALE,
        targetFps: 30,
        targetResolution: '2k',
      }),
    ).rejects.toThrow('does not support target resolution');
  });

  it('answers not found for a video outside the organization', async () => {
    const { service } = createService({ video: false });

    await expect(
      service.quote({ organizationId }, videoId, {
        model: MODEL_KEYS.REPLICATE_TOPAZ_VIDEO_UPSCALE,
        targetFps: 30,
        targetResolution: '1080p',
      }),
    ).rejects.toThrow('not found');
  });

  it('answers not found for a video outside the key brand limit', async () => {
    const { findFirst, service } = createService({ duration: 6 });
    findFirst.mockImplementation(
      async ({ where }: { where: { brandId?: { in: string[] } } }) =>
        where.brandId?.in.includes('brand-own') === false
          ? null
          : { metadata: { duration: 6 } },
    );
    const request = {
      model: MODEL_KEYS.REPLICATE_TOPAZ_VIDEO_UPSCALE,
      targetFps: 30,
      targetResolution: '1080p',
    };

    await expect(
      service.quote(
        { allowedBrandIds: ['brand-other'], organizationId },
        videoId,
        request,
      ),
    ).rejects.toThrow('not found');
    await expect(
      service.quote(
        { allowedBrandIds: ['brand-own'], organizationId },
        videoId,
        request,
      ),
    ).resolves.toBe(12);
  });
});
