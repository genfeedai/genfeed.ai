import { describe, expect, it } from 'vitest';
import {
  ASPECT_RATIOS,
  DEFAULT_VIDEO_DURATION,
  getImageGenerationQualityCreditMultiplier,
  getVideoGenerationResolutionCreditMultiplier,
  IMAGE_NODE_TYPES,
  LUMA_ASPECT_RATIOS,
  LUMA_NODE_TYPES,
  OUTPUT_FORMATS,
  PRICING,
  quoteImageGenerationQualityCredits,
  quoteTopazVideoUpscaleCredits,
  quoteVideoExtensionCredits,
  quoteVideoGenerationCredits,
  RESOLUTIONS,
  TOPAZ_NODE_TYPES,
  VIDEO_ASPECT_RATIOS,
  VIDEO_DURATIONS,
  VIDEO_NODE_TYPES,
  VIDEO_RESOLUTIONS,
} from './provider-pricing';

describe('PRICING constants', () => {
  it('should have nano-banana pricing', () => {
    expect(PRICING['nano-banana']).toBe(0.039);
  });

  it('should have nano-banana-pro with resolution tiers', () => {
    expect(PRICING['nano-banana-pro']['1K']).toBe(0.15);
    expect(PRICING['nano-banana-pro']['2K']).toBe(0.15);
    expect(PRICING['nano-banana-pro']['4K']).toBe(0.3);
  });

  it('should have veo video pricing with audio options', () => {
    expect(PRICING['veo-3.1-fast'].withAudio).toBe(0.15);
    expect(PRICING['veo-3.1-fast'].withoutAudio).toBe(0.1);
  });

  it('should have luma reframe pricing', () => {
    expect(PRICING['luma-reframe-image']['photon-flash-1']).toBe(0.01);
    expect(PRICING['luma-reframe-video']).toBe(0.06);
  });

  it('should have topaz upscale pricing tiers', () => {
    expect(Array.isArray(PRICING['topaz-image-upscale'])).toBe(true);
    expect(PRICING['topaz-image-upscale'][0]).toHaveProperty('maxMP');
    expect(PRICING['topaz-image-upscale'][0]).toHaveProperty('price');
  });

  it('should have topaz video upscale pricing', () => {
    expect(PRICING['topaz-video-upscale']['720p-15']).toBe(0.014);
    expect(PRICING['topaz-video-upscale']['1080p-30']).toBe(0.101);
  });

  it('quotes 4K higher than 1080p for the same video', () => {
    expect(quoteTopazVideoUpscaleCredits(100, '4k', 30)).toBeGreaterThan(
      quoteTopazVideoUpscaleCredits(100, '1080p', 30),
    );
  });

  it('prices every provider-valid Topaz FPS instead of falling back', () => {
    expect(quoteTopazVideoUpscaleCredits(100, '1080p', 60)).toBeGreaterThan(
      quoteTopazVideoUpscaleCredits(100, '1080p', 30),
    );
    expect(quoteTopazVideoUpscaleCredits(100, '1080p', 16)).toBeGreaterThan(0);
  });

  it('quotes generation resolution before dispatch using provider bands', () => {
    expect(
      getVideoGenerationResolutionCreditMultiplier(
        'kwaivgi/kling-v3-omni-video',
        '4k',
      ),
    ).toBe(2.5);
    expect(
      quoteVideoGenerationCredits({
        cost: 10,
        costPerUnit: 10,
        duration: 5,
        modelKey: 'bytedance/seedance-2.5',
        pricingType: 'per-second',
        resolution: '4k',
      }),
    ).toBe(200);
  });

  it('scales P-Video 2 Pro from its 768p speed seed by the Replicate bands', () => {
    const key = 'prunaai/p-video-2-pro';
    expect(getVideoGenerationResolutionCreditMultiplier(key, '768p')).toBe(1);
    expect(
      getVideoGenerationResolutionCreditMultiplier(key, '480p') * 0.035,
    ).toBeCloseTo(0.02, 6);
    expect(
      getVideoGenerationResolutionCreditMultiplier(key, '1080p') * 0.035,
    ).toBeCloseTo(0.055, 6);
  });

  it('scales Gemini Omni Flash 1.2 from its 720p seed by the fal per-second bands', () => {
    const key = 'fal/google/gemini-omni-flash';
    expect(getVideoGenerationResolutionCreditMultiplier(key, '720p')).toBe(1);
    expect(
      getVideoGenerationResolutionCreditMultiplier(key, '360p') * 0.0819,
    ).toBeCloseTo(0.0273, 6);
    expect(
      getVideoGenerationResolutionCreditMultiplier(key, '1080p') * 0.0819,
    ).toBeCloseTo(0.1229, 6);
    expect(
      getVideoGenerationResolutionCreditMultiplier(key, '4k') * 0.0819,
    ).toBeCloseTo(0.2457, 6);
  });

  it('bills HeyGen Video 1 on fal at 3x for 1080p and 2K, the fal list ratio', () => {
    const key = 'fal/heygen/heygen-video/text-to-video';
    expect(getVideoGenerationResolutionCreditMultiplier(key, '768p')).toBe(1);
    expect(getVideoGenerationResolutionCreditMultiplier(key, '480p')).toBe(1);
    expect(getVideoGenerationResolutionCreditMultiplier(key, '1080p')).toBe(3);
    expect(getVideoGenerationResolutionCreditMultiplier(key, '2K')).toBe(3);
  });

  it('bills missing or auto GPT Image 2.5 quality at the max catalog band', () => {
    expect(
      getImageGenerationQualityCreditMultiplier('openai/gpt-image-2.5-flare'),
    ).toBe(1);
    expect(
      getImageGenerationQualityCreditMultiplier(
        'openai/gpt-image-2.5-sunburst',
        'auto',
      ),
    ).toBe(1);
    expect(
      quoteImageGenerationQualityCredits(
        70,
        'openai/gpt-image-2.5-flare',
        'low',
      ),
    ).toBeLessThan(70);
    expect(
      quoteImageGenerationQualityCredits(
        70,
        'openai/gpt-image-2.5-flare',
        'max',
      ),
    ).toBe(70);
  });

  it('quotes MiniMax 768P below its published 2K band', () => {
    const quote = (resolution: string) =>
      quoteVideoGenerationCredits({
        cost: 135,
        costPerUnit: 27,
        duration: 5,
        modelKey: 'minimax/h3',
        pricingType: 'per-second',
        resolution,
      });

    expect(quote('2K')).toBeGreaterThan(quote('768P'));
  });

  it('quotes MiniMax H3 Lite 480P at its published $0.025 against $0.04 at 768P', () => {
    const quote = (resolution: string) =>
      quoteVideoGenerationCredits({
        cost: 67,
        costPerUnit: 14,
        duration: 5,
        modelKey: 'minimax/h3-lite',
        pricingType: 'per-second',
        resolution,
      });

    expect(quote('480P')).toBeLessThan(quote('768P'));
    expect(quote('480P')).toBe(Math.ceil(quote('768P') * (0.025 / 0.04)));
  });

  it('quotes Kling 4.5 Preview at its 1080p seed and discounts the 480p draft', () => {
    const quote = (resolution?: string) =>
      quoteVideoGenerationCredits({
        cost: 657,
        costPerUnit: 66,
        duration: 45,
        modelKey: 'fal/kling/v4.5-preview/text-to-video',
        pricingType: 'per-second',
        resolution,
      });

    expect(quote('1080p')).toBe(45 * 66);
    expect(quote()).toBe(quote('1080p'));
    expect(quote('480p')).toBe(Math.ceil(45 * 66 * (0.049 / 0.197)));
  });

  it('quotes Seedance 2.6 above its 720p seed for 1080p and 4K', () => {
    const quote = (resolution?: string) =>
      quoteVideoGenerationCredits({
        cost: 843,
        costPerUnit: 169,
        duration: 30,
        modelKey: 'fal/bytedance/seedance-2.6/text-to-video',
        pricingType: 'per-second',
        resolution,
      });

    expect(quote('720p')).toBe(30 * 169);
    expect(quote()).toBe(quote('720p'));
    // fal: 1920x1080x30x24/1024 tokens at $0.0256/1k, 3840x2160 at $0.0104/1k.
    expect(quote('1080p') * 0.003).toBeCloseTo(37.32, 0);
    expect(quote('4K') * 0.003).toBeCloseTo(60.65, 0);
    expect(quote('1080p') * 0.003).toBeGreaterThanOrEqual(37.32);
    expect(quote('4K') * 0.003).toBeGreaterThanOrEqual(60.65);
  });

  it('quotes Seedance 2.0 Mini on fal by pixels', () => {
    const quote = (resolution?: string) =>
      quoteVideoGenerationCredits({
        cost: 252,
        costPerUnit: 51,
        duration: 10,
        modelKey: 'fal/bytedance/seedance-2.0/mini/reference-to-video',
        pricingType: 'per-second',
        resolution,
      });

    expect(quote()).toBe(quote('720p'));
    // fal: width x height x 10 x 24 / 1024 tokens at $0.007 per 1,000.
    expect(quote('720p') * 0.003).toBeCloseTo(1.53, 2);
    expect(quote('480p') * 0.003).toBeGreaterThanOrEqual(0.703);
    expect(quote('480p')).toBeLessThan(quote('720p') / 2);
  });

  it('quotes MiniMax H3 Max 1080P above its published 768P band', () => {
    const quote = (resolution: string) =>
      quoteVideoGenerationCredits({
        cost: 134,
        costPerUnit: 27,
        duration: 5,
        modelKey: 'fal/minimax/h3-max/text-to-video',
        pricingType: 'per-second',
        resolution,
      });

    expect(quote('1080P')).toBeGreaterThan(quote('768P'));
    expect(quote('1080P')).toBe(quote('768P') * 2);
    expect(quote('480P')).toBeLessThan(quote('768P'));
    expect(quote('480P')).toBe(Math.ceil(quote('768P') * (0.05 / 0.08)));
  });

  it('charges a fabricated extension for the continuation and stitch only', () => {
    const input = {
      cost: 10,
      duration: 8,
      modelKey: 'google/veo-3.1',
    };

    expect(
      quoteVideoExtensionCredits({ ...input, dispatchMode: 'fabricated' }),
    ).toBe(11);
    expect(
      quoteVideoExtensionCredits({ ...input, dispatchMode: 'native' }),
    ).toBe(10);
  });

  it('should have legacy aliases', () => {
    expect(PRICING['imagen-4-fast']).toBe(0.039);
    expect(PRICING['imagen-4']).toBe(0.15);
  });

  it('should have llama pricing', () => {
    expect(PRICING.llama).toBe(0.0000095);
  });
});

describe('Node type constants', () => {
  it('should have IMAGE_NODE_TYPES', () => {
    expect(IMAGE_NODE_TYPES).toContain('imageGen');
    expect(IMAGE_NODE_TYPES).toContain('image-gen');
    expect(IMAGE_NODE_TYPES).toContain('ImageGenNode');
  });

  it('should have VIDEO_NODE_TYPES', () => {
    expect(VIDEO_NODE_TYPES).toContain('videoGen');
    expect(VIDEO_NODE_TYPES).toContain('video-gen');
    expect(VIDEO_NODE_TYPES).toContain('VideoGenNode');
  });

  it('should have LUMA_NODE_TYPES with specific variants', () => {
    expect(LUMA_NODE_TYPES).toContain('reframe');
    expect(LUMA_NODE_TYPES).toContain('lumaReframeImage');
    expect(LUMA_NODE_TYPES).toContain('lumaReframeVideo');
  });

  it('should have TOPAZ_NODE_TYPES with specific variants', () => {
    expect(TOPAZ_NODE_TYPES).toContain('upscale');
    expect(TOPAZ_NODE_TYPES).toContain('topazImageUpscale');
    expect(TOPAZ_NODE_TYPES).toContain('topazVideoUpscale');
  });
});

describe('UI option arrays', () => {
  it('should have ASPECT_RATIOS', () => {
    expect(ASPECT_RATIOS.length).toBeGreaterThan(0);
    expect(ASPECT_RATIOS).toContain('1:1');
    expect(ASPECT_RATIOS).toContain('16:9');
    expect(ASPECT_RATIOS).toContain('9:16');
  });

  it('should have VIDEO_ASPECT_RATIOS', () => {
    expect(VIDEO_ASPECT_RATIOS).toContain('16:9');
    expect(VIDEO_ASPECT_RATIOS).toContain('9:16');
  });

  it('should have LUMA_ASPECT_RATIOS', () => {
    expect(LUMA_ASPECT_RATIOS.length).toBeGreaterThan(0);
    expect(LUMA_ASPECT_RATIOS).toContain('1:1');
  });

  it('should have RESOLUTIONS', () => {
    expect(RESOLUTIONS).toContain('1K');
    expect(RESOLUTIONS).toContain('2K');
    expect(RESOLUTIONS).toContain('4K');
  });

  it('should have VIDEO_RESOLUTIONS', () => {
    expect(VIDEO_RESOLUTIONS).toContain('720p');
    expect(VIDEO_RESOLUTIONS).toContain('1080p');
  });

  it('should have VIDEO_DURATIONS', () => {
    expect(VIDEO_DURATIONS).toContain(4);
    expect(VIDEO_DURATIONS).toContain(6);
    expect(VIDEO_DURATIONS).toContain(8);
  });

  it('should have OUTPUT_FORMATS', () => {
    expect(OUTPUT_FORMATS).toContain('jpg');
    expect(OUTPUT_FORMATS).toContain('png');
    expect(OUTPUT_FORMATS).toContain('webp');
  });

  it('should have DEFAULT_VIDEO_DURATION', () => {
    expect(DEFAULT_VIDEO_DURATION).toBe(8);
  });
});
