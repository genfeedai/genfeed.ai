import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_MODEL_PRICES } from './model-prices';

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: { apiEndpoint: 'https://api.example.test/v1' },
}));

const fetchMock = vi.fn<(url: string) => Promise<Response>>();

function rate(creditsPerUnit: number, unit: string, when = {}) {
  return { creditsPerUnit, unit, when };
}

function catalog(flux1k: number, creditRates = true) {
  const model = (key: string, category: string, rates: unknown[]) => ({
    attributes: {
      category,
      key,
      label: key,
      provider: 'replicate',
      ...(creditRates ? { creditRates: rates } : {}),
    },
    id: key,
  });
  return {
    data: [
      model('black-forest-labs/flux-3-image', 'image', [
        rate(1, 'output', { resolution: '768sq' }),
        rate(flux1k, 'output', { resolution: '1k' }),
        rate(20.5, 'output', { resolution: '2k' }),
        rate(60, 'output', { resolution: '4k' }),
      ]),
      model('minimax/h3', 'video', [
        rate(10, 'second', { resolution: '768P' }),
        rate(15.5, 'second', { resolution: '2K' }),
      ]),
      model('heygen/avatar', 'avatar', [rate(5.775, 'second')]),
      model('heygen/heygen-avatar-6', 'avatar', [
        rate(20, 'second', { resolution: '2k' }),
      ]),
      model('elevenlabs/eleven_v4', 'voice', [rate(0.012, 'character')]),
      model('heygen/heygen-voice-1', 'voice', [rate(9, 'character')]),
    ],
  };
}

function answer({
  detail = { marginMultiplier: 1.25 },
  list,
}: {
  detail?: unknown;
  list: unknown;
}) {
  fetchMock.mockImplementation(async (url) =>
    Response.json(url.includes('/public/models/') ? detail : list),
  );
}

async function load() {
  vi.resetModules();
  const { getModelPrices } = await import('./model-prices-loader');
  return getModelPrices();
}

describe('getModelPrices', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('works out every quoted price from the API, rounding a job up once', async () => {
    answer({ list: catalog(12) });

    expect(await load()).toEqual({
      avatar4s: { maxCredits: 80, minCredits: 24 },
      image1kTo2k: { maxCredits: 21, minCredits: 12 },
      image4k: { maxCredits: 60, minCredits: 60 },
      markupPercent: 25,
      video8s: { maxCredits: 124, minCredits: 80 },
      voice1kCharacters: { maxCredits: 12, minCredits: 12 },
    });
  });

  it('follows a price changed in the API', async () => {
    answer({ list: catalog(12) });
    const before = await load();
    answer({ list: catalog(18) });
    const after = await load();

    expect(before.image1kTo2k?.minCredits).toBe(12);
    expect(after.image1kTo2k?.minCredits).toBe(18);
  });

  it('gives no price when the API does not state credits yet', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    answer({ detail: {}, list: catalog(12, false) });

    expect(await load()).toEqual(NO_MODEL_PRICES);
  });

  it('gives no range when one end of it has no price', async () => {
    const list = catalog(12);
    list.data[1].attributes.creditRates?.pop();
    answer({ list });

    expect((await load()).video8s).toBeNull();
  });

  describe('while the API is down', () => {
    beforeEach(() => {
      vi.stubEnv('NODE_ENV', 'production');
      fetchMock.mockRejectedValue(new Error('down'));
    });

    it('fails the regeneration of a live page, which keeps the last one', async () => {
      await expect(load()).rejects.toThrow('keeping the last page');
    });

    it('builds a page without numbers', async () => {
      vi.stubEnv('NEXT_PHASE', 'phase-production-build');

      expect(await load()).toEqual(NO_MODEL_PRICES);
    });
  });
});
