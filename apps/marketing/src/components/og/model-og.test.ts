// @vitest-environment node
import type { PublicModelDetail } from '@genfeedai/contracts/interfaces';
import { renderModelOg } from '@web-components/og/model-og';
import { describe, expect, it } from 'vitest';

const SAMPLE_MODEL: PublicModelDetail = {
  aspectRatios: ['16:9', '9:16'],
  capabilities: ['text-to-video'],
  category: 'video',
  cost: 150,
  costPerUnit: 30,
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
  marginMultiplier: 1.5,
  maxOutputs: 4,
  maxReferences: 50,
  minCost: 60,
  priceHistory: [],
  pricingType: 'per-second',
  provider: 'replicate',
  providers: [
    {
      billingUnit: 'second',
      endpoint: 'alibaba/happy-wan/text-to-video',
      id: 'offer-fal',
      isActive: true,
      isCheapest: true,
      isPrimary: false,
      isPromotionActive: true,
      maxUnitPriceUsd: 0.2,
      minUnitPriceUsd: 0.05,
      priority: 1,
      promoDiscountPct: 50,
      promoEndsAt: '2026-12-14T23:59:59Z',
      provider: 'fal',
      rates: [],
      sourceUrl: 'https://fal.ai/models/alibaba/happy-wan/text-to-video',
      verifiedAt: '2026-12-08T08:50:00Z',
    },
    {
      billingUnit: 'second',
      endpoint: 'alibaba/happywan',
      id: 'offer-rep',
      isActive: true,
      isCheapest: false,
      isPrimary: true,
      isPromotionActive: false,
      maxUnitPriceUsd: 0.2,
      minUnitPriceUsd: 0.05,
      priority: 0,
      promoDiscountPct: null,
      promoEndsAt: null,
      provider: 'replicate',
      rates: [],
      sourceUrl: 'https://replicate.com/alibaba/happywan',
      verifiedAt: '2026-12-08T08:50:00Z',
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

  it('renders dark-panel providers with high-contrast paper ink without errors', async () => {
    const response = await renderModelOg({
      ...SAMPLE_MODEL,
      label: 'Seedance 2.5 Director',
      provider: 'leonardo',
      providers: [
        {
          ...SAMPLE_MODEL.providers[1],
          isCheapest: true,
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
