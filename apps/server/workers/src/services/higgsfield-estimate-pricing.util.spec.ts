import {
  type HiggsfieldEstimator,
  observeHiggsfieldEstimatePricing,
} from '@workers/services/higgsfield-estimate-pricing.util';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-20T00:00:00.000Z');
const sourceUrl = 'https://docs.higgsfield.ai/docs/models/x/y.md';
const IMAGE = { format: 'uri', type: 'string' };
const PROMPT = { type: 'string' };

function observe(
  properties: Record<string, unknown>,
  estimate: HiggsfieldEstimator,
  required: string[] = ['prompt'],
) {
  return observeHiggsfieldEstimatePricing(
    { inputSchema: { properties, required }, sourceUrl },
    estimate,
    NOW,
  );
}

/** The provider rounds every total up to a tenth of a cent. */
const roundUp = (usd: number) => Math.ceil(usd * 1000 - 1e-9) / 1000;

describe('observeHiggsfieldEstimatePricing', () => {
  it('works out one per-second rate that covers both stated totals', async () => {
    const estimate = vi.fn(async (input: Record<string, unknown>) =>
      input.duration === 10 ? 0.315 : 0.158,
    );

    const pricing = await observe(
      {
        cfg_scale: { default: 0.5, maximum: 1, minimum: 0, type: 'number' },
        duration: { default: 5, enum: [5, 10], type: 'integer' },
        image_url: IMAGE,
        negative_prompt: PROMPT,
        prompt: PROMPT,
      },
      estimate,
      ['prompt', 'image_url'],
    );

    expect(pricing).toEqual({
      currency: 'USD',
      rates: [
        {
          component: 'output',
          isPerOutput: true,
          unit: 'second',
          unitPriceUsd: 0.0316,
          when: {},
        },
      ],
      source: 'higgsfield-estimate',
      sourceUrl,
      verifiedAt: NOW.toISOString(),
    });
    expect(estimate.mock.calls[0]?.[0]).toMatchObject({
      duration: 5,
      image_url: expect.stringMatching(/^https:/),
      prompt: expect.any(String),
    });
  });

  it('states one rate per resolution and sound choice', async () => {
    const perSecond = (input: Record<string, unknown>) =>
      (input.resolution === '1080p' ? 0.2 : 0.1) *
      (input.generate_audio ? 1.5 : 1);

    const { rates } = await observe(
      {
        duration: { maximum: 30, minimum: 4, type: 'integer' },
        generate_audio: { default: true, type: 'boolean' },
        prompt: PROMPT,
        resolution: { default: '720p', enum: ['720p', '1080p'] },
      },
      async (input) => roundUp(perSecond(input) * Number(input.duration)),
    );

    expect(rates.map(({ unitPriceUsd, when }) => [when, unitPriceUsd])).toEqual(
      expect.arrayContaining([
        [{ generate_audio: true, resolution: '1080p' }, 0.3],
        [{ generate_audio: false, resolution: '1080p' }, 0.2],
        [{ generate_audio: true, resolution: '720p' }, 0.15],
        [{ generate_audio: false, resolution: '720p' }, 0.1],
      ]),
    );
    expect(rates).toHaveLength(4);
  });

  it('prices an image per output and asks for a single one', async () => {
    const estimate = vi.fn(async (input: Record<string, unknown>) =>
      input.resolution === '2k' ? 0.04 : 0.02,
    );

    const { rates } = await observe(
      {
        num_images: { default: 4, maximum: 4, minimum: 1, type: 'integer' },
        prompt: PROMPT,
        resolution: { default: '1k', enum: ['1k', '2k'] },
      },
      estimate,
    );

    expect(rates).toEqual([
      {
        component: 'output',
        unit: 'output',
        unitPriceUsd: 0.02,
        when: { resolution: '1k' },
      },
      {
        component: 'output',
        unit: 'output',
        unitPriceUsd: 0.04,
        when: { resolution: '2k' },
      },
    ]);
    expect(estimate.mock.calls.every(([input]) => input.num_images === 1)).toBe(
      true,
    );
  });

  it('refuses a rate that a field we do not price can raise', async () => {
    await expect(
      observe(
        {
          prompt: PROMPT,
          prompt_extend: { default: false, type: 'boolean' },
        },
        async (input) => (input.prompt_extend ? 0.03 : 0.015),
      ),
    ).rejects.toMatchObject({ reason: 'estimate_rises_with:prompt_extend' });
  });

  it('refuses a price that more reference images raise', async () => {
    await expect(
      observe(
        {
          image_urls: { items: IMAGE, maxItems: 4, type: 'array' },
          prompt: PROMPT,
        },
        async (input) =>
          0.02 +
          0.01 *
            (Array.isArray(input.image_urls) ? input.image_urls.length : 0),
      ),
    ).rejects.toMatchObject({ reason: 'estimate_rises_with:image_urls' });
  });

  it('accepts a field that only makes a request cheaper', async () => {
    const { rates } = await observe(
      {
        bitrate_mode: { default: 'high', enum: ['standard', 'high'] },
        prompt: PROMPT,
      },
      async (input) => (input.bitrate_mode === 'high' ? 0.05 : 0.03),
    );
    expect(rates[0]?.unitPriceUsd).toBe(0.05);
  });

  it('refuses a per-second rate that changes with length', async () => {
    await expect(
      observe(
        { duration: { enum: [5, 10], type: 'integer' }, prompt: PROMPT },
        async (input) => (input.duration === 10 ? 0.9 : 0.25),
      ),
    ).rejects.toMatchObject({ reason: 'estimate_rate_varies_with_duration' });
  });

  it.each([
    [
      { resolution: { type: 'string' } },
      'unenumerated_pricing_selector:resolution',
    ],
    [{ video_url: IMAGE }, 'estimate_needs_source_media:video_url'],
    [{ audio_url: IMAGE }, 'estimate_needs_source_media:audio_url'],
    [{ camera: { type: 'object' } }, 'estimate_field_unreadable:camera'],
  ])('sends no request for %j', async (properties, reason) => {
    const estimate = vi.fn(async () => 1);
    await expect(
      observe({ prompt: PROMPT, ...properties }, estimate),
    ).rejects.toMatchObject({ reason });
    expect(estimate).not.toHaveBeenCalled();
  });

  it('reads an optional field written as a nullable choice', async () => {
    await expect(
      observe(
        {
          end_image_url: { anyOf: [IMAGE, { type: 'null' }], default: null },
          prompt: PROMPT,
        },
        async (input) => (input.end_image_url ? 0.2 : 0.1),
      ),
    ).rejects.toMatchObject({ reason: 'estimate_rises_with:end_image_url' });
  });
});
