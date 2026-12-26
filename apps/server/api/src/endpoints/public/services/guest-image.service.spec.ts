import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { FAL_FLUX_SCHNELL_INPUT_SCHEMA } from '@api/seeds/model-provider-offers.seed';
import type { CacheService } from '@api/services/cache/cache.service';
import { findReviewedRateSheetEntry } from '@genfeedai/pricing';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { afterEach, expect, it, vi } from 'vitest';
import {
  readDeviceCheckKey,
  redeemTrial,
  renderGuestImage,
  renderGuestOffer,
} from './guest-image.service';

const send = vi.hoisted(() => vi.fn());
const ssmWithFakeSend = vi.hoisted(
  () => async (importOriginal: <T>() => Promise<T>) => ({
    ...(await importOriginal<typeof import('@aws-sdk/client-ssm')>()),
    SSMClient: class {
      send = send;
    },
  }),
);
vi.mock('@aws-sdk/client-ssm', ssmWithFakeSend);

afterEach(() => {
  send.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('reads only the encrypted trial key with the API task identity in hosted mode', async () => {
  vi.stubEnv('GENFEED_CLOUD', 'true');
  const key = {
    teamId: '0123456789',
    keyId: 'ABCDEFGHIJ',
    privateKey: 'fixture',
  };
  send.mockResolvedValue({
    Parameter: { Type: 'SecureString', Value: JSON.stringify(key) },
  });
  await expect(readDeviceCheckKey()).resolves.toEqual(key);
  expect(send.mock.calls[0][0].input).toEqual({
    Name: '/genfeed/devicecheck/production',
    WithDecryption: true,
  });
});

it.each([undefined, { Type: 'String', Value: '{}' }])(
  'refuses missing or plaintext hosted parameters',
  async (Parameter) => {
    vi.stubEnv('GENFEED_CLOUD', 'true');
    send.mockResolvedValue({ Parameter });
    await expect(readDeviceCheckKey()).rejects.toThrow(
      'DeviceCheck unavailable',
    );
  },
);

it('refuses the trial when the key client cannot load, and tries the load again', async () => {
  vi.stubEnv('GENFEED_CLOUD', 'true');
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  vi.resetModules();
  vi.doMock('@aws-sdk/client-ssm', () => {
    throw new Error('client failed to load');
  });
  const { GuestImageService } = await import('./guest-image.service');
  const withLock = vi.fn();
  const service = new GuestImageService(
    { withLock } as unknown as CacheService,
    asConfigService({ get: () => 'fake' }),
    {} as ModelCreditQuoteService,
  );
  const unavailable = 'The free image is unavailable right now.';
  await expect(service.generate('device', 'flowers')).rejects.toThrow(
    unavailable,
  );
  expect(send).not.toHaveBeenCalled();

  vi.doMock('@aws-sdk/client-ssm', ssmWithFakeSend);
  send.mockResolvedValue({ Parameter: undefined });
  await expect(service.generate('device', 'flowers')).rejects.toThrow(
    unavailable,
  );
  expect(send).toHaveBeenCalledTimes(1);

  // Neither Apple nor the paid provider was called, and no trial was redeemed.
  expect(request).not.toHaveBeenCalled();
  expect(withLock).not.toHaveBeenCalled();
});

it('refuses repeat redemption without submitting a paid request', async () => {
  const render = vi.fn();
  await expect(
    redeemTrial(async () => ({ bit0: true, bit1: false }), render),
  ).rejects.toThrow('used');
  expect(render).not.toHaveBeenCalled();
});
it('marks a delivered image without clearing the unrelated bit', async () => {
  let state = { bit0: false, bit1: true };
  const check = async (next?: typeof state) => {
    if (next) state = next;
    return state;
  };
  await expect(redeemTrial(check, async () => 'preview')).resolves.toEqual({
    imageUrl: 'preview',
  });
  expect(state).toEqual({ bit0: true, bit1: true });
});
it('fails closed on unavailable eligibility and does not consume a failed render', async () => {
  const check = vi.fn().mockResolvedValue({ bit0: false, bit1: false });
  await expect(
    redeemTrial(check, async () => {
      throw new Error('offline');
    }),
  ).rejects.toThrow('offline');
  expect(check).toHaveBeenCalledTimes(1);
  const render = vi.fn();
  await expect(
    redeemTrial(async () => {
      throw new Error('invalid');
    }, render),
  ).rejects.toThrow('invalid');
  expect(render).not.toHaveBeenCalled();
});
it('does not deliver an image when Apple refuses the update', async () => {
  const check = vi
    .fn()
    .mockResolvedValueOnce({ bit0: false, bit1: false })
    .mockRejectedValueOnce(new Error('unavailable'));
  await expect(redeemTrial(check, async () => 'preview')).rejects.toThrow(
    'unavailable',
  );
});
it('fixes the provider, output count and safety settings', async () => {
  const request = vi.fn().mockResolvedValue(
    Response.json({
      images: [{ url: 'https://v3.fal.media/image.jpg' }],
      has_nsfw_concepts: [false],
    }),
  );
  vi.stubGlobal('fetch', request);
  expect(await renderGuestImage('flowers', 'fake')).toBe(
    'https://v3.fal.media/image.jpg',
  );
  expect(request.mock.calls[0][0]).toBe('https://fal.run/fal-ai/flux/schnell');
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    prompt: 'flowers',
    num_images: 1,
    num_inference_steps: 4,
    enable_safety_checker: true,
    image_size: 'square_hd',
  });
});
it('rejects unsafe output', async () => {
  vi.stubGlobal('fetch', async () =>
    Response.json({
      images: [{ url: 'https://v3.fal.media/image.jpg' }],
      has_nsfw_concepts: [true],
    }),
  );
  await expect(renderGuestImage('flowers', 'fake')).rejects.toThrow();
});

const key = 'black-forest-labs/flux-schnell';
const alternative = 'fal-ai/flux/schnell';
const delivered = {
  model: key,
  input: { disable_safety_checker: false },
  error: null,
  status: 'succeeded',
  output: ['https://replicate.delivery/guest.jpg'],
};

function guest(pinnedProvider: string | null = null) {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  const config = asConfigService({
    get: (name: string) =>
      name === 'REPLICATE_KEY' ? 'image-key' : 'alternate-key',
  });
  const offers = [
    ['replicate', key],
    ['fal', alternative],
  ].map(([provider, endpoint], priority) => {
    const pricing = findReviewedRateSheetEntry(provider, endpoint);
    return {
      id: provider,
      priority,
      isActive: true,
      executionModel: {
        id: provider,
        category: 'image',
        key: endpoint,
        endpoint,
        provider,
        organizationId: null,
        isActive: true,
        isDeleted: false,
        isFree: false,
        pricingType: 'conditional',
        cost: 0,
        costPerUnit: null,
        minCost: null,
        providerCostUsd: null,
        providerSchemaFamily: 'image',
        providerInputSchema:
          provider === 'fal'
            ? FAL_FLUX_SCHNELL_INPUT_SCHEMA
            : { type: 'object', properties: { prompt: { type: 'string' } } },
        reviewedProviderContractVersion: 'v1',
        pendingProviderContractVersion: null,
        providerContracts: [
          {
            provider,
            endpoint,
            version: 'v1',
            reviewStatus: 'approved',
            mappingStatus: 'supported',
            pricing: { ...pricing, currency: 'USD' },
            discoveredAt: new Date(),
            lastSeenAt: new Date(),
          },
        ],
      },
    };
  });
  const model = {
    ...offers[0].executionModel,
    pinnedProvider,
    providerOffers: offers,
  };
  const prisma = asPrismaService({
    model: { findFirst: vi.fn().mockResolvedValue(model) },
    providerRoutingSetting: { findMany: vi.fn().mockResolvedValue([]) },
  });
  const service = new ModelCreditQuoteService(
    new ModelsService(prisma, createMockLogger()),
  );
  return {
    request,
    offers,
    render: () => renderGuestOffer('flowers', config, service),
  };
}

it('routes the free square to the cheaper active offer with the checker on and redeems once', async () => {
  const { request, render } = guest();
  request.mockResolvedValueOnce(Response.json(delivered));
  let state = { bit0: false, bit1: true };
  const check = async (next?: typeof state) => {
    if (next) state = next;
    return state;
  };
  expect(await redeemTrial(check, render)).toEqual({
    imageUrl: delivered.output[0],
  });
  expect(state).toEqual({ bit0: true, bit1: true });
  await expect(redeemTrial(check, render)).rejects.toThrow('used');
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    'https://api.replicate.com/v1/models/black-forest-labs/flux-schnell/predictions',
  ]);
  const init = request.mock.calls[0][1];
  expect(init.headers.Authorization).toBe('Bearer image-key');
  expect(JSON.parse(init.body)).toEqual({
    input: {
      prompt: 'flowers',
      aspect_ratio: '1:1',
      num_inference_steps: 4,
      num_outputs: 1,
      megapixels: '1',
      go_fast: false,
      output_format: 'jpg',
      disable_safety_checker: false,
    },
  });
});

it('keeps the original safety verdict and endpoint on a confirmed refusal', async () => {
  const { request, render } = guest();
  request
    .mockResolvedValueOnce(
      Response.json({ detail: 'no credit' }, { status: 402 }),
    )
    .mockResolvedValueOnce(
      Response.json({
        images: [{ url: 'https://fal.media/guest.jpg' }],
        has_nsfw_concepts: [false],
      }),
    );
  expect(await render()).toBe('https://fal.media/guest.jpg');
  expect(request.mock.calls[1][0]).toBe('https://fal.run/fal-ai/flux/schnell');
  expect(request.mock.calls[1][1].headers.Authorization).toBe(
    'Key alternate-key',
  );
});

it('uses the screened backup only after an explicit exhausted balance on the first offer', async () => {
  const { request, offers, render } = guest();
  const contract = offers[1].executionModel.providerContracts[0];
  contract.pricing.rates = contract.pricing.rates?.map((rate) => ({
    ...rate,
    unitPriceUsd: 0.0005,
  }));
  request
    .mockResolvedValueOnce(
      Response.json(
        { detail: 'Account has exhausted balance' },
        { status: 403 },
      ),
    )
    .mockResolvedValueOnce(Response.json(delivered));
  expect(await render()).toBe(delivered.output[0]);
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    'https://fal.run/fal-ai/flux/schnell',
    'https://api.replicate.com/v1/models/black-forest-labs/flux-schnell/predictions',
  ]);
});

it('honors a pinned offer and refuses to bypass it on a quota error', async () => {
  const { request, render } = guest('replicate');
  request.mockResolvedValueOnce(Response.json({}, { status: 402 }));
  await expect(render()).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(1);
});

it.each([
  { output: [] },
  { output: ['https://replicate.delivery.bad.example/out'] },
  { input: {} },
  { input: { disable_safety_checker: true } },
  { status: 'failed' },
  { error: 'unsafe' },
  { output: [...delivered.output, ...delivered.output] },
])(
  'rejects unsafe or incomplete predictions without fallback or redemption: %j',
  async (change) => {
    const { request, render } = guest();
    request.mockResolvedValueOnce(Response.json({ ...delivered, ...change }));
    const check = vi.fn().mockResolvedValue({ bit0: false, bit1: true });
    await expect(redeemTrial(check, render)).rejects.toThrow();
    expect(check.mock.calls).toEqual([[]]);
    expect(request).toHaveBeenCalledTimes(1);
  },
);

it('never switches after ambiguous acceptance or a poll refusal', async () => {
  const f = guest();
  f.request.mockRejectedValueOnce(new Error('connection lost'));
  await expect(f.render()).rejects.toThrow('connection lost');
  expect(f.request).toHaveBeenCalledTimes(1);
  f.request
    .mockResolvedValueOnce(Response.json({ id: 'job-1', status: 'processing' }))
    .mockResolvedValueOnce(Response.json({}, { status: 402 }));
  await expect(f.render()).rejects.toThrow('Prediction unavailable');
  expect(f.request.mock.calls.slice(1).map(([url]) => url)).toEqual([
    'https://api.replicate.com/v1/models/black-forest-labs/flux-schnell/predictions',
    'https://api.replicate.com/v1/predictions/job-1',
  ]);
});
