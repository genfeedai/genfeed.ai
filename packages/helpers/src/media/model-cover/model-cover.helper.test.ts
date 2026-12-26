import { describe, expect, it } from 'vitest';
import { modelCoverUrl } from './model-cover.helper';

describe('modelCoverUrl', () => {
  it('points a model with a cover at its file on the CDN', () => {
    expect(modelCoverUrl('google/nano-banana-3')).toBe(
      'https://cdn.genfeed.ai/assets/models/google-nano-banana-3.webp',
    );
    expect(modelCoverUrl('fal/kling/v4.5-preview/text-to-video')).toBe(
      'https://cdn.genfeed.ai/assets/models/fal-kling-v4-5-preview-text-to-video.webp',
    );
  });

  it('never builds an address for a model without one', () => {
    expect(modelCoverUrl('acme/private-lora')).toBeUndefined();
    expect(modelCoverUrl(undefined)).toBeUndefined();
  });
});
