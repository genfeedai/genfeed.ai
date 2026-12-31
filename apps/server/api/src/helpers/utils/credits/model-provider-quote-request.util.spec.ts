import { billableProfile } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { modelBillableQuoteSnapshotSchema } from '@api/helpers/utils/credits/model-billable-quote.schema';
import { normalizeModelProviderQuoteRequest } from '@api/helpers/utils/credits/model-provider-quote-request.util';
import { quoteModelBillablePricing } from '@genfeedai/pricing';
import { describe, expect, it } from 'vitest';

function conditionalProfile() {
  return billableProfile({
    requiredSelectorKeys: ['resolution', 'audio'],
    reviewedPricing: {
      currency: 'USD',
      sourceUrl: 'https://example.test/rates',
      verifiedAt: '2026-09-30T00:00:00.000Z',
      version: 'test-v1',
      reviewStatus: 'approved',
      invariantSelectors: ['quality'],
      rates: [
        {
          component: 'video',
          unit: 'second',
          unitPriceUsd: 0.2,
          when: { resolution: '4k', audio: false },
          isPerOutput: true,
        },
      ],
    },
  });
}
describe('shared provider billable dimension normalization', () => {
  describe('a price for leaving the resolution out', () => {
    const credits = (resolutions: string[], resolution?: string) => {
      const profile = billableProfile({
        provider: 'replicate',
        rateVersion: 'test-v1',
        requiredSelectorKeys: ['resolution'],
        reviewedPricing: {
          currency: 'USD',
          rates: resolutions.map((name) => ({
            component: 'output',
            isPerOutput: true,
            unit: 'second',
            unitPriceUsd: name === '720p' ? 0.2 : 0.1,
            when: { resolution: name },
          })),
          reviewStatus: 'approved',
          sourceUrl: 'https://replicate.com/owner/video',
          verifiedAt: '2026-12-01T00:00:00.000Z',
          version: 'test-v1',
        },
      });
      const providerInput = { duration: 5, ...(resolution && { resolution }) };
      const quote = quoteModelBillablePricing(
        profile,
        normalizeModelProviderQuoteRequest(profile, profile.key, {
          providerInput,
        }),
        1,
        '2026-12-29T00:00:00.000Z',
        { input: providerInput, kind: 'dispatch' },
      );
      return quote.status === 'priced' ? quote.snapshot.credits : quote.status;
    };

    it('is charged only when the request names no resolution', () => {
      expect(credits(['720p', 'unset'])).toBe(50);
      expect(credits(['720p', 'unset'], '720p')).toBe(100);
    });

    it('is never assumed when the provider states none', () => {
      expect(credits(['720p', '480p'])).toBe('unresolved');
    });
  });

  function nativeProfile() {
    return billableProfile({
      provider: 'fal',
      rateVersion: 'test-v1',
      requiredSelectorKeys: ['resolution'],
      reviewedPricing: {
        currency: 'USD',
        reviewStatus: 'approved',
        verifiedAt: '2026-10-10T00:00:00.000Z',
        version: 'test-v1',
        sourceUrl:
          'https://fal.ai/models/bytedance/seedance-2.5/reference-to-video',
        rates: [
          {
            component: 'output',
            unit: 'video-token',
            unitPriceUsd: 0.0000214,
            when: { resolution: '720p' },
          },
          {
            component: 'input',
            unit: 'input-video-token',
            unitPriceUsd: 0.00001284,
            when: { resolution: '720p' },
          },
        ],
      },
    });
  }
  describe('Replicate reference video seconds', () => {
    function h3Profile() {
      return billableProfile({
        provider: 'replicate',
        rateVersion: 'test-v1',
        requiredSelectorKeys: ['resolution'],
        reviewedPricing: {
          currency: 'USD',
          reviewStatus: 'approved',
          verifiedAt: '2026-12-01T00:00:00.000Z',
          version: 'test-v1',
          sourceUrl: 'https://replicate.com/minimax/h3',
          rates: [
            {
              component: 'output',
              isPerOutput: true,
              unit: 'second',
              unitPriceUsd: 0.08,
              when: { resolution: '768P' },
            },
            {
              component: 'input-second',
              unit: 'input-second',
              unitPriceUsd: 0.08,
              when: { resolution: '768P' },
            },
          ],
        },
      });
    }
    const quote = (
      input: Parameters<typeof normalizeModelProviderQuoteRequest>[2],
    ) =>
      quoteModelBillablePricing(
        h3Profile(),
        normalizeModelProviderQuoteRequest(h3Profile(), 'test/model', input),
        1,
        '2026-12-01T00:00:00.000Z',
      );

    it('bills no reference seconds for a request without reference videos', () => {
      const result = quote({
        providerInput: {
          duration: 4,
          reference_video_urls: [],
          resolution: '768P',
        },
      });
      if (result.status !== 'priced') throw new Error(result.reason);
      expect(result.snapshot.providerCostUsd).toBeCloseTo(0.32, 10);
    });

    it('bills the measured reference seconds with the output seconds', () => {
      const result = quote({
        inputDuration: 15,
        providerInput: {
          duration: 4,
          reference_video_urls: ['https://example.test/ref.mp4'],
          resolution: '768P',
        },
      });
      if (result.status !== 'priced') throw new Error(result.reason);
      expect(result.snapshot.providerCostUsd).toBeCloseTo(1.52, 10);
    });

    it('does not price a request with reference videos and no measured seconds', () => {
      const result = quote({
        providerInput: {
          duration: 4,
          reference_video_urls: ['https://example.test/ref.mp4'],
          resolution: '768P',
        },
      });
      expect(result.status).not.toBe('priced');
    });
  });

  it('derives native Seedance dimensions and fixed frame rate from the final dispatch rather than the client canvas', () => {
    expect(
      normalizeModelProviderQuoteRequest(nativeProfile(), 'test/model', {
        width: 1,
        height: 1,
        framesPerSecond: 1,
        duration: 1,
        inputDuration: 99,
        providerInput: {
          resolution: '720p',
          aspect_ratio: '4:3',
          duration: '8',
          video_urls: [],
        },
      }),
    ).toMatchObject({
      width: 1112,
      height: 834,
      framesPerSecond: 24,
      duration: 8,
      inputDuration: 0,
    });
  });
  it('selects a rate that names the frame rate the same way at the quote and at dispatch', () => {
    const profile = nativeProfile();
    for (const rate of profile.reviewedPricing?.rates ?? [])
      rate.when.framesPerSecond = 24;

    expect(
      normalizeModelProviderQuoteRequest(profile, 'test/model', {
        providerInput: {
          aspect_ratio: '9:16',
          duration: '8',
          resolution: '720p',
        },
      }).selectors,
    ).toEqual({ framesPerSecond: 24, resolution: '720p' });
  });
  it('does not substitute caller samples for automatic provider output size or duration', () => {
    const result = normalizeModelProviderQuoteRequest(
      nativeProfile(),
      'test/model',
      {
        width: 1280,
        height: 720,
        duration: 5,
        providerInput: {
          resolution: '720p',
          aspect_ratio: 'auto',
          duration: 'auto',
        },
      },
    );
    expect(result).not.toHaveProperty('width');
    expect(result).not.toHaveProperty('height');
    expect(result).not.toHaveProperty('duration');
  });
  it.each([
    ['720p', '16:9', 1280, 720],
    ['1080p', '9:16', 1080, 1920],
    ['4k', '16:9', 3840, 2160],
    ['4k', '1:1', 2880, 2880],
    ['4k', '21:9', 4398, 1886],
    // fal picks the shape: quoted at the largest one so it never undercharges.
    ['720p', 'auto', 1112, 834],
    ['1080p', 'auto', 2206, 946],
    ['4k', 'auto', 3326, 2494],
  ])('sizes Seedance 2.6 %s %s output', (resolution, aspect, width, height) => {
    const profile = nativeProfile();
    if (!profile.reviewedPricing) throw new Error('Missing reviewed pricing');
    profile.reviewedPricing.sourceUrl =
      'https://fal.ai/models/bytedance/seedance-2.6/image-to-video';

    expect(
      normalizeModelProviderQuoteRequest(profile, 'test/model', {
        providerInput: { aspect_ratio: aspect, duration: '30', resolution },
      }),
    ).toMatchObject({
      duration: 30,
      framesPerSecond: 24,
      height,
      inputDuration: 0,
      width,
    });
  });
  it.each([
    ['2.5', undefined],
    ['2.6', 1],
    ['2.7', 1],
    ['3.0', 1],
  ])(
    'bills the frames fal adds to a Seedance %s clip, not the ones a caller claims',
    (version, extraFrames) => {
      const profile = nativeProfile();
      if (!profile.reviewedPricing) throw new Error('Missing reviewed pricing');
      profile.reviewedPricing.sourceUrl = `https://fal.ai/models/bytedance/seedance-${version}/text-to-video`;

      const request = normalizeModelProviderQuoteRequest(
        profile,
        'test/model',
        {
          extraFrames: 99,
          providerInput: {
            aspect_ratio: '16:9',
            duration: '5',
            resolution: '720p',
          },
        },
      );

      expect(request).toMatchObject({ height: 720, width: 1280 });
      expect(request.extraFrames).toBe(extraFrames);
    },
  );
  it('requires resolved input video duration when the prepared dispatch contains reference videos', () => {
    const request = {
      providerInput: {
        resolution: '720p',
        aspect_ratio: '16:9',
        duration: '5',
        video_urls: ['https://cdn.test/reference.mp4'],
      },
    };
    expect(
      normalizeModelProviderQuoteRequest(
        nativeProfile(),
        'test/model',
        request,
      ),
    ).not.toHaveProperty('inputDuration');
    expect(
      normalizeModelProviderQuoteRequest(nativeProfile(), 'test/model', {
        ...request,
        inputDuration: 10,
        referenceEvidenceHash: 'a'.repeat(64),
      }),
    ).toMatchObject({
      inputDuration: 10,
      referenceEvidenceHash: 'a'.repeat(64),
    });
    for (const referenceEvidenceHash of [undefined, 'client-claim']) {
      expect(
        normalizeModelProviderQuoteRequest(nativeProfile(), 'test/model', {
          ...request,
          inputDuration: 10,
          referenceEvidenceHash,
        }),
      ).not.toHaveProperty('inputDuration');
    }
  });
  it('preserves the opaque reference binding through the frozen quote schema', () => {
    const quote = quoteModelBillablePricing(
      nativeProfile(),
      {
        modelKey: 'test/model',
        provider: 'fal',
        width: 1280,
        height: 720,
        duration: 5,
        extraFrames: 1,
        framesPerSecond: 24,
        inputDuration: 4,
        referenceEvidenceHash: 'a'.repeat(64),
        selectors: { resolution: '720p' },
      },
      1,
      '2026-10-10T01:00:00.000Z',
    );
    if (quote.status !== 'priced') throw new Error(quote.reason);
    const parsed = modelBillableQuoteSnapshotSchema.parse(
      JSON.parse(JSON.stringify(quote.snapshot)),
    );
    expect(parsed.quantities.referenceEvidenceHash).toBe('a'.repeat(64));
    expect(parsed.quantities.inputDuration).toBe(4);
    expect(parsed.quantities.extraFrames).toBe(1);
    expect(() =>
      modelBillableQuoteSnapshotSchema.parse({
        ...parsed,
        quantities: {
          ...parsed.quantities,
          referenceEvidenceHash: 'client-claim',
        },
      }),
    ).toThrow();
  });
  it('projects final prepared numeric strings and seconds over supplied estimates', () => {
    expect(
      normalizeModelProviderQuoteRequest(billableProfile(), 'test/model', {
        duration: 2,
        requests: 1,
        outputs: 1,
        organizationId: 'org',
        providerInput: {
          seconds: '6',
          width: '1080',
          height: 1920,
          prompt: 'private prompt',
          api_key: 'fixture-only',
        },
      }),
    ).toEqual({
      modelKey: 'test/model',
      provider: 'replicate',
      duration: 6,
      width: 1080,
      height: 1920,
      requests: 1,
      outputs: 1,
      selectors: {},
    });
  });
  it('uses explicit false audio and the reviewed selector set without retaining unknown fields', () => {
    expect(
      normalizeModelProviderQuoteRequest(conditionalProfile(), 'test/model', {
        selectors: { resolution: '720p', unreviewed: 'excluded' },
        providerInput: {
          resolution: '4k',
          generate_audio: false,
          quality: 'high',
          irrelevant: true,
        },
      }),
    ).toMatchObject({
      selectors: { resolution: '4k', audio: false, quality: 'high' },
    });
    expect(
      normalizeModelProviderQuoteRequest(conditionalProfile(), 'test/model', {
        selectors: { unreviewed: 'excluded' },
      }).selectors,
    ).toEqual({});
  });
  it('keeps future normalization bound to the frozen profile after catalog selector changes', () => {
    const frozen = conditionalProfile();
    const changed = billableProfile({ requiredSelectorKeys: ['mode'] });
    const input = {
      providerInput: { resolution: '4k', generate_audio: false, mode: 'turbo' },
    };
    const original = normalizeModelProviderQuoteRequest(
      frozen,
      'test/model',
      input,
    );
    expect(
      normalizeModelProviderQuoteRequest(changed, 'test/model', input)
        .selectors,
    ).toEqual({ mode: 'turbo' });
    expect(
      normalizeModelProviderQuoteRequest(frozen, 'test/model', input),
    ).toEqual(original);
  });
  it('does not invent absent request counts or duration', () => {
    const normalized = normalizeModelProviderQuoteRequest(
      billableProfile(),
      'test/model',
      {},
    );
    expect(normalized).toEqual({
      modelKey: 'test/model',
      provider: 'replicate',
    });
    expect(normalized).not.toHaveProperty('duration');
    expect(normalized).not.toHaveProperty('outputs');
  });
  it('preserves existing invalid-dimension projection behavior without mutating caller input', () => {
    const input = {
      duration: 2,
      providerInput: { duration: -1, width: Infinity, height: 'NaN' },
    };
    expect(
      normalizeModelProviderQuoteRequest(
        billableProfile(),
        'test/model',
        input,
      ),
    ).toEqual({
      modelKey: 'test/model',
      provider: 'replicate',
      duration: 2,
      selectors: {},
    });
    expect(input).toEqual({
      duration: 2,
      providerInput: { duration: -1, width: Infinity, height: 'NaN' },
    });
  });
  it('retains exact caller model/provider identity and the existing genfeed provider alias', () => {
    expect(
      normalizeModelProviderQuoteRequest(
        billableProfile(),
        'owner/model:version',
        { provider: 'genfeedai' },
      ),
    ).toEqual({
      modelKey: 'owner/model:version',
      provider: 'genfeed-ai',
    });
  });
  describe('input-megapixel rates', () => {
    function klein() {
      return billableProfile({
        key: 'black-forest-labs/flux-2-klein-4b',
        rateVersion: 'test-v1',
        reviewedPricing: {
          currency: 'USD',
          reviewStatus: 'approved',
          sourceUrl: 'https://replicate.com/black-forest-labs/flux-2-klein-4b',
          verifiedAt: '2026-10-18T00:00:00.000Z',
          version: 'test-v1',
          rates: [
            {
              component: 'input',
              unit: 'input-megapixel',
              unitPriceUsd: 0.001,
              isPerOutput: true,
              when: {},
            },
            {
              component: 'output',
              unit: 'megapixel',
              unitPriceUsd: 0.001,
              when: { output_megapixels: '2' },
              isPerOutput: true,
            },
          ],
        },
      });
    }
    it('uses zero input pixels with no pictures and binds the dispatched MP tier', () => {
      expect(
        normalizeModelProviderQuoteRequest(klein(), klein().key, {
          height: 1000,
          width: 1000,
          outputs: 1,
          providerInput: { images: [], output_megapixels: '2' },
        }),
      ).toMatchObject({
        inputMegapixels: 0,
        selectors: { output_megapixels: '2' },
      });
      expect(() =>
        normalizeModelProviderQuoteRequest(klein(), klein().key, {
          providerInput: { images: ['ref'], output_megapixels: '1' },
          inputMegapixels: 1,
        }),
      ).toThrow('reference picture');
    });
    it('requires an explicit output target even with no pictures', () => {
      expect(() =>
        normalizeModelProviderQuoteRequest(klein(), klein().key, {
          providerInput: { images: [] },
        }),
      ).toThrow(/output size/);
    });
    it('keeps an input size the caller measured', () => {
      expect(
        normalizeModelProviderQuoteRequest(klein(), 'test/model', {
          inputMegapixels: 2,
        }).inputMegapixels,
      ).toBe(2);
    });
    it('adds nothing for a profile without an input-megapixel rate', () => {
      expect(
        normalizeModelProviderQuoteRequest(billableProfile(), 'test/model', {}),
      ).not.toHaveProperty('inputMegapixels');
    });
  });

  describe('fal input-second billing (Muse Video 2)', () => {
    function muse() {
      return billableProfile({
        key: 'fal/meta/muse-video-2/text-to-video',
        provider: 'fal',
        rateVersion: 'rv-muse',
        requiredSelectorKeys: ['resolution'],
        reviewedPricing: {
          version: 'rv-muse',
          currency: 'USD',
          reviewStatus: 'approved',
          sourceUrl: 'https://fal.ai/models/meta/muse-video-2/text-to-video',
          verifiedAt: '2026-12-17T00:00:00.000Z',
          rates: [
            {
              component: 'output',
              unit: 'second',
              unitPriceUsd: 0.08,
              when: { resolution: '720p' },
              isPerOutput: true,
            },
            {
              component: 'input-second',
              unit: 'input-second',
              unitPriceUsd: 0.08,
              when: { resolution: '720p' },
            },
          ],
        },
      });
    }

    it('defaults inputDuration to 0 for text/image runs without video input', () => {
      const request = normalizeModelProviderQuoteRequest(
        muse(),
        'fal/meta/muse-video-2/text-to-video',
        {
          duration: 5,
          providerInput: { duration: 5, prompt: 'test', resolution: '720p' },
        },
      );
      expect(request.inputDuration).toBe(0);
      const quote = quoteModelBillablePricing(
        muse(),
        request,
        1,
        '2026-12-17T01:00:00.000Z',
      );
      expect(quote).toMatchObject({
        status: 'priced',
        snapshot: { providerCostUsd: 0.4 },
      });
    });

    it('bills both input and output seconds for continue-video and video-to-video', () => {
      const request = normalizeModelProviderQuoteRequest(
        muse(),
        'fal/meta/muse-video-2/text-to-video',
        {
          duration: 5,
          inputDuration: 5,
          providerInput: {
            duration: 5,
            prompt: 'continue',
            resolution: '720p',
            video_url: 'https://cdn.test/kling.mp4',
          },
        },
      );
      const quote = quoteModelBillablePricing(
        muse(),
        request,
        1,
        '2026-12-17T01:00:00.000Z',
      );
      expect(quote).toMatchObject({
        status: 'priced',
        snapshot: { providerCostUsd: 0.8 },
      });
    });

    it('refuses to price video_url or video_urls without measured inputDuration', () => {
      for (const providerInput of [
        {
          duration: 5,
          resolution: '720p',
          video_url: 'https://cdn.test/clip.mp4',
        },
        {
          duration: 5,
          resolution: '720p',
          video_urls: ['https://cdn.test/clip.mp4'],
        },
      ]) {
        const request = normalizeModelProviderQuoteRequest(
          muse(),
          'fal/meta/muse-video-2/text-to-video',
          { duration: 5, providerInput },
        );
        expect(request.inputDuration).toBeUndefined();
        const quote = quoteModelBillablePricing(
          muse(),
          request,
          1,
          '2026-12-17T01:00:00.000Z',
        );
        expect(quote).toMatchObject({ status: 'unresolved' });
      }
    });
  });
});
