import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';

vi.mock('@api/services/integrations/fal/services/fal.service', () => ({
  FalService: class FalService {},
}));
vi.mock(
  '@api/services/integrations/managed-inference-runtime/managed-inference-runtime.service',
  () => ({
    ManagedInferenceRuntimeService: class ManagedInferenceRuntimeService {},
  }),
);
vi.mock(
  '@api/services/integrations/leonardoai/services/leonardoai.service',
  () => ({
    LeonardoAIService: class LeonardoAIService {},
  }),
);
vi.mock(
  '@api/services/integrations/replicate/services/replicate.service',
  () => ({
    ReplicateService: class ReplicateService {},
  }),
);

import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import {
  ManagedInferenceOperation,
  ManagedInferenceProvider,
  ManagedInferenceRequestDto,
} from '@api/endpoints/v1/managed-inference/dto/managed-inference-request.dto';
import type { ManagedInferenceAuthenticatedRequest } from '@api/endpoints/v1/managed-inference/interfaces/managed-inference.interfaces';
import { ManagedInferenceService } from '@api/endpoints/v1/managed-inference/managed-inference.service';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import type { FalService } from '@api/services/integrations/fal/services/fal.service';
import type { LeonardoAIService } from '@api/services/integrations/leonardoai/services/leonardoai.service';
import type { ManagedInferenceRuntimeService } from '@api/services/integrations/managed-inference-runtime/managed-inference-runtime.service';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { PollUntilService } from '@api/shared/services/poll-until/poll-until.service';
import { createApprovedRates } from '@api/shared/testing/approved-rates.fixture';
import { createStepChargeLedger } from '@api/shared/testing/step-charge-ledger.fixture';
import { createMockLogger } from '@libs/logger/logger.mock';

const request = {
  user: {
    brandId: 'brand-1',
    id: 'user-1',
    organizationId: 'org-1',
    userId: 'user-1',
  },
} as ManagedInferenceAuthenticatedRequest;

/**
 * The organization's credit balance and ledger, the hosted providers and the
 * dedicated Genfeed video runtime. Provider runs are recorded in the order
 * they reach a provider.
 */
function setup({
  approvedRates = {} as Parameters<typeof createApprovedRates>[0],
  balance = 100,
  dedicatedOrgs = ['org-1'],
  leonardoGenerationId = 'generation-1' as string | null,
  prediction = {
    output: ['https://replicate.test/1.webp', 'https://replicate.test/2.webp'],
    status: 'succeeded',
  } as Record<string, unknown>,
  providerError = null as Error | null,
  settleError = undefined as Error | undefined,
} = {}) {
  const ledger = createStepChargeLedger({ balance, settleError });
  const providerRuns: { input: unknown; model: string; provider: string }[] =
    [];
  const runtimeJobs = new Map<string, unknown>();
  const run =
    (provider: string, output: (model: string) => unknown) =>
    async (model: string, input: unknown) => {
      providerRuns.push({ input, model, provider });
      if (providerError) throw providerError;
      return output(model);
    };
  const fal = {
    generateImage: run('fal:image', (model) => ({
      url: `https://img.test/${model}.jpg`,
    })),
    generateVideo: run('fal:video', (model) => ({
      url: `https://video.test/${model}.mp4`,
    })),
  };
  const runtime = {
    generateManagedVideoForOrg: async (input: Record<string, unknown>) => {
      providerRuns.push({ input, model: 'runtime', provider: 'genfeedai' });
      const jobId = `job-${runtimeJobs.size + 1}`;
      runtimeJobs.set(jobId, {
        output: { video_url: 'https://video.test/genfeed.mp4' },
        status: 'completed',
      });
      return { jobId };
    },
    hasDedicatedInstanceForOrg: async (organizationId: string) =>
      dedicatedOrgs.includes(organizationId),
    pollManagedJobForOrg: async (_org: string, _kind: string, jobId: string) =>
      runtimeJobs.get(jobId) ?? null,
  };
  const leonardo = {
    generateImage: async () => leonardoGenerationId ?? undefined,
    waitForImage: async (generationId: string) =>
      `https://leonardo.test/${generationId}.jpg`,
  };
  const replicate = {
    getPrediction: async (id: string) => ({ id, ...prediction }),
    runModel: run('replicate', () => 'prediction-1'),
  };
  const silent = () => undefined;
  const logger = createMockLogger({ error: silent, log: silent, warn: silent });
  const service = new ManagedInferenceService(
    generationKindsWithOff(),
    fal as unknown as FalService,
    runtime as unknown as ManagedInferenceRuntimeService,
    leonardo as unknown as LeonardoAIService,
    replicate as unknown as ReplicateService,
    new PollUntilService(logger),
    new ModelCreditQuoteService({
      findBillablePricingProfile: async () => null,
      prisma: createApprovedRates(approvedRates),
    } as unknown as ModelsService),
    ledger.workCharge,
  );
  return { ledger, providerRuns, service };
}

/** One megapixel at $0.025: 2.5 cents, 4 credits with the margin. */
const falImage: ManagedInferenceRequestDto = {
  input: { image_size: { height: 1000, width: 1000 }, prompt: 'test' },
  model: 'fal-ai/flux/dev',
  operation: ManagedInferenceOperation.IMAGE,
  provider: ManagedInferenceProvider.FAL,
};

const replicateImage: ManagedInferenceRequestDto = {
  ...falImage,
  input: { prompt: 'test' },
  model: 'black-forest-labs/flux-schnell',
  provider: ManagedInferenceProvider.REPLICATE,
};

const leonardoImage: ManagedInferenceRequestDto = {
  ...falImage,
  model: 'leonardo-image',
  provider: ManagedInferenceProvider.LEONARDO,
};

/** Five seconds at $0.018: 9 cents, 14 credits with the margin. */
const replicateVideo: ManagedInferenceRequestDto = {
  input: { duration: 5, prompt: 'test', resolution: '480p' },
  model: 'bytedance/seedance-1-lite',
  operation: ManagedInferenceOperation.VIDEO,
  provider: ManagedInferenceProvider.REPLICATE,
};

const genfeedVideo: ManagedInferenceRequestDto = {
  input: {
    imageUrl: 'https://img.test/source.jpg',
    prompt: 'cinematic pan',
  },
  model: 'genfeedai/wan-i2v-lora',
  operation: ManagedInferenceOperation.VIDEO,
  provider: ManagedInferenceProvider.GENFEEDAI,
};

describe('ManagedInferenceService', () => {
  beforeEach(() => {
    vi.stubEnv('GENFEED_CLOUD', 'true');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    { credits: 4, dto: falImage, name: 'one image' },
    {
      credits: 12,
      dto: { ...falImage, input: { ...falImage.input, num_images: '3' } },
      name: 'every image asked for',
    },
    {
      credits: 2,
      dto: replicateImage,
      name: 'a cheap image, at the lowest price a model can have',
    },
    { credits: 14, dto: replicateVideo, name: 'the length of a video' },
    {
      credits: 27,
      dto: {
        ...replicateVideo,
        input: { ...replicateVideo.input, duration: 10 },
      },
      name: 'a longer video',
    },
    {
      credits: 1,
      dto: genfeedVideo,
      name: 'a video on the dedicated runtime',
    },
  ])('charges $credits credits for $name', async ({ credits, dto }) => {
    const { ledger, service } = setup();

    const result = await service.execute(dto, request);

    expect(result).toMatchObject({
      creditsDebited: credits,
      model: dto.model,
      operation: dto.operation,
      provider: dto.provider,
    });
    expect(ledger.charges).toEqual([credits]);
    expect(ledger.balance()).toBe(100 - credits);
    expect(ledger.heldCredits()).toBe(0);
  });

  it('charges the new price once another rate is approved in the registry', async () => {
    const approvedRates = { 'fal:fal-ai/flux/dev': { unitPriceUsd: 0.1 } };
    const { ledger, service } = setup({ approvedRates });

    await service.execute(falImage, request);
    approvedRates['fal:fal-ai/flux/dev'] = { unitPriceUsd: 0.2 };
    const { creditsDebited } = await service.execute(falImage, request);

    expect(creditsDebited).toBe(30);
    expect(ledger.charges).toEqual([15, 30]);
  });

  it('charges the model price, whatever amount the caller sends', async () => {
    const { ledger, service } = setup();
    const dto = (await new ValidationPipe().transform(
      { ...falImage, credits: 1 },
      { metatype: ManagedInferenceRequestDto, type: 'body' },
    )) as ManagedInferenceRequestDto;
    expect(dto).not.toHaveProperty('credits');

    const { creditsDebited } = await service.execute(dto, request);

    expect(creditsDebited).toBe(4);
    expect(ledger.charges).toEqual([4]);
  });

  it('reports no debit when the charge for a finished image cannot be settled', async () => {
    const { ledger, service } = setup({
      settleError: new Error('wallet unavailable'),
    });

    const result = await service.execute(falImage, request);

    expect(result).toMatchObject({
      creditsDebited: 0,
      output: { url: expect.any(String) },
    });
    expect(ledger.charges).toEqual([]);
    expect(ledger.owedSettlements()).toEqual({
      'hold-1': expect.objectContaining({ actualCredits: 4 }),
    });
  });

  it('returns the media fal made', async () => {
    const { service } = setup();

    const { output } = await service.execute(falImage, request);

    expect(output).toEqual({ url: 'https://img.test/fal-ai/flux/dev.jpg' });
  });

  it.each([
    {
      dto: {
        ...falImage,
        model: 'fal-ai/kling-video/v1/standard/text-to-video',
        operation: ManagedInferenceOperation.VIDEO,
      },
      name: 'a model without a price',
      status: 503,
    },
    {
      dto: leonardoImage,
      name: 'a Leonardo image, which has no price',
      status: 503,
    },
    {
      dto: { ...leonardoImage, model: 'black-forest-labs/flux-schnell' },
      name: 'a Leonardo image under the name of a priced model',
      status: 503,
    },
    {
      dto: {
        ...falImage,
        input: { height: 64, prompt: 'test', width: 64 },
      },
      name: 'a size the model does not read',
      status: 503,
    },
    {
      dto: { ...falImage, input: { ...falImage.input, num_images: 0 } },
      name: 'a number of images that is not a positive whole number',
      status: 400,
    },
    {
      dto: {
        ...replicateVideo,
        input: { ...replicateVideo.input, seconds: 1 },
      },
      name: 'two lengths for one video',
      status: 400,
    },
    {
      dto: {
        ...replicateVideo,
        input: { ...replicateVideo.input },
        model: 'kwaivgi/kling-avatar-v2',
      },
      name: 'a model as long as its source file',
      status: 400,
    },
    {
      dto: { ...falImage, model: 'crun/model' },
      name: 'a crun model',
      status: 400,
    },
  ])('refuses $name before the provider runs', async ({ dto, status }) => {
    const { ledger, providerRuns, service } = setup();

    await expect(service.execute(dto, request)).rejects.toHaveProperty(
      'status',
      status,
    );
    expect(providerRuns).toEqual([]);
    expect(ledger.charges).toEqual([]);
    expect(ledger.heldCredits()).toBe(0);
  });

  it('returns 402 before the provider runs when the balance is too low', async () => {
    const { ledger, providerRuns, service } = setup({ balance: 3 });

    await expect(service.execute(falImage, request)).rejects.toHaveProperty(
      'status',
      402,
    );
    expect(ledger.charges).toEqual([]);
    expect(providerRuns).toEqual([]);
  });

  it('runs free on a self-hosted install, priced or not', async () => {
    vi.stubEnv('GENFEED_CLOUD', '');
    const { ledger, service } = setup({ balance: 0 });

    const { creditsDebited } = await service.execute(leonardoImage, request);

    expect(creditsDebited).toBe(0);
    expect(ledger.charges).toEqual([]);
  });

  it('runs genfeedai video on the organization dedicated runtime and waits for the render', async () => {
    const { providerRuns, service } = setup();

    const result = await service.execute(genfeedVideo, request);

    expect(result.output).toEqual({
      jobId: 'job-1',
      url: 'https://video.test/genfeed.mp4',
    });
    expect(providerRuns).toEqual([
      {
        input: expect.objectContaining({
          imageUrl: 'https://img.test/source.jpg',
          organizationId: 'org-1',
          prompt: 'cinematic pan',
        }),
        model: 'runtime',
        provider: 'genfeedai',
      },
    ]);
  });

  it('rejects genfeedai video before debit when the organization has no dedicated runtime', async () => {
    const { ledger, providerRuns, service } = setup({
      dedicatedOrgs: [],
    });

    await expect(service.execute(genfeedVideo, request)).rejects.toHaveProperty(
      'status',
      403,
    );
    expect(ledger.charges).toEqual([]);
    expect(providerRuns).toEqual([]);
  });

  it('returns the images a Replicate model made, not its job id', async () => {
    const { service } = setup();

    const { output } = await service.execute(replicateImage, request);

    expect(output).toEqual({
      url: 'https://replicate.test/1.webp',
      urls: ['https://replicate.test/1.webp', 'https://replicate.test/2.webp'],
    });
  });

  it('returns the video a Replicate model made, not its job id', async () => {
    const { service } = setup({
      prediction: {
        output: 'https://replicate.test/clip.mp4',
        status: 'succeeded',
      },
    });

    const { output } = await service.execute(replicateVideo, request);

    expect(output).toEqual({
      url: 'https://replicate.test/clip.mp4',
      urls: ['https://replicate.test/clip.mp4'],
    });
  });

  describe('Leonardo on a self-hosted install', () => {
    beforeEach(() => {
      vi.stubEnv('GENFEED_CLOUD', '');
    });

    it('returns the image Leonardo made, not its job id', async () => {
      const { service } = setup();

      const { output } = await service.execute(leonardoImage, request);

      expect(output).toEqual({
        url: 'https://leonardo.test/generation-1.jpg',
      });
    });

    it('fails when Leonardo does not accept the request', async () => {
      const { service } = setup({ leonardoGenerationId: null });

      await expect(service.execute(leonardoImage, request)).rejects.toThrow(
        'Leonardo did not accept the image request',
      );
    });
  });

  it.each([
    {
      dto: falImage,
      message: 'provider failed',
      name: 'the provider call fails',
      options: { providerError: new Error('provider failed') },
    },
    {
      dto: replicateImage,
      message: 'out of memory',
      name: 'a Replicate job fails after it was accepted',
      options: { prediction: { error: 'out of memory', status: 'failed' } },
    },
  ])('charges nothing when $name', async ({ dto, message, options }) => {
    const { ledger, service } = setup(options);

    await expect(service.execute(dto, request)).rejects.toThrow(message);
    expect(ledger.charges).toEqual([]);
    expect(ledger.heldCredits()).toBe(0);
    expect(ledger.balance()).toBe(100);
  });
});
