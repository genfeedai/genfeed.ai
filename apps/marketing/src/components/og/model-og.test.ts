// @vitest-environment node
import type { PublicModelDetail } from '@genfeedai/contracts/interfaces';
import { renderModelOg } from '@web-components/og/model-og';
import { describe, expect, it } from 'vitest';

const SAMPLE_MODEL: PublicModelDetail = {
  aspectRatios: ['16:9', '9:16'],
  capabilities: ['text-to-video'],
  category: 'video',
  creditRates: [
    { creditsPerUnit: 12.5, unit: 'second', when: { resolution: '720p' } },
    { creditsPerUnit: 31, unit: 'second', when: { resolution: '1080p' } },
  ],
  defaultDuration: 5,
  durations: [2, 45],
  hasAudioToggle: true,
  hasEndFrame: true,
  hasResolutionOptions: true,
  id: 'model-happywan',
  isDefault: false,
  isHighlighted: true,
  key: 'alibaba/happywan',
  label: 'HappyWan',
  maxOutputs: 4,
  maxReferences: 50,
  pricingType: 'per-second',
  provider: 'replicate',
  providers: [
    {
      endpoint: 'alibaba/happy-wan/text-to-video',
      id: 'offer-fal',
      isActive: true,
      isPrimary: false,
      provider: 'fal',
    },
    {
      endpoint: 'alibaba/happywan',
      id: 'offer-rep',
      isActive: true,
      isPrimary: true,
      provider: 'replicate',
    },
  ],
  qualityTier: 'high',
  recommendedFor: [],
  slug: 'alibaba-happywan',
  speedTier: 'medium',
  supportsFeatures: [],
};

describe('renderModelOg', () => {
  it('returns a valid 1200x630 PNG OG card with cache headers', async () => {
    const response = await renderModelOg(SAMPLE_MODEL);
    const bytes = new Uint8Array(await response.arrayBuffer());

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('image/png');
    expect(response.headers.get('cache-control')).toContain('max-age=300');
    // PNG magic signature
    expect([...bytes.slice(0, 8)]).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
  });

  it('renders a dark-panel provider and a model without a listed price', async () => {
    const response = await renderModelOg({
      ...SAMPLE_MODEL,
      creditRates: [],
      label: 'Seedance 2.5 Director',
      provider: 'leonardo',
      providers: [
        {
          ...SAMPLE_MODEL.providers[1],
          provider: 'leonardo',
        },
      ],
      slug: 'bytedance-seedance-2-5',
    });
    const bytes = new Uint8Array(await response.arrayBuffer());

    expect(response.status).toBe(200);
    expect([...bytes.slice(0, 8)]).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
  });
});
