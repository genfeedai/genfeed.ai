import type { PublicModelDetail } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@web-hooks/ui/use-marketing-entrance', () => ({
  useMarketingEntrance: () => ({ current: null }),
}));

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    apiEndpoint: 'https://api.genfeed.test/v1',
    apps: { app: 'https://app.genfeed.test' },
  },
}));

vi.mock('@web-components/buttons/tracked/ButtonTracked', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('@web-components/PageLayout', () => ({
  default: ({
    children,
    description,
    heroActions,
    heroVisual,
    title,
  }: {
    children: ReactNode;
    description: ReactNode;
    heroActions: ReactNode;
    heroVisual: ReactNode;
    title: ReactNode;
  }) => (
    <main>
      <h1>{title}</h1>
      <p>{description}</p>
      {heroActions}
      {heroVisual}
      {children}
    </main>
  ),
}));

const { generateMetadata, default: ModelDetailPage } = await import('./page');

const HAPPYWAN_DETAIL: PublicModelDetail = {
  aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
  capabilities: ['text-to-video', 'image-to-video'],
  category: 'video',
  cost: 150,
  costPerUnit: 30,
  costTier: 'medium',
  defaultAspectRatio: '16:9',
  defaultDuration: 5,
  description:
    'Alibaba HappyWan — single-pass 2-45s video with native audio and up to 50 reference images.',
  durations: [2, 5, 10, 45],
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
  priceHistory: [
    {
      billingUnit: 'second',
      contractVersion: 'v1',
      currency: 'USD',
      endpoint: 'alibaba/happywan',
      eventType: 'VERIFIED',
      id: 'obs-rep',
      isPromotion: false,
      maxUnitPriceUsd: 0.2,
      minUnitPriceUsd: 0.05,
      observedAt: '2026-12-08T08:50:00Z',
      promoDiscountPct: null,
      promoEndsAt: null,
      provider: 'replicate',
      rates: [
        {
          component: 'output',
          isPerOutput: true,
          unit: 'second',
          unitPriceUsd: 0.2,
          when: { resolution: '1080p' },
        },
      ],
      sourceUrl: 'https://replicate.com/alibaba/happywan',
    },
    {
      billingUnit: 'second',
      contractVersion: 'v2',
      currency: 'USD',
      endpoint: 'alibaba/happy-wan/text-to-video',
      eventType: 'PROMO_DETECTED',
      id: 'obs-fal',
      isPromotion: true,
      maxUnitPriceUsd: 0.1,
      minUnitPriceUsd: 0.025,
      observedAt: '2026-12-08T09:00:00Z',
      promoDiscountPct: 50,
      promoEndsAt: '2026-12-14T23:59:59Z',
      provider: 'fal',
      rates: [
        {
          component: 'output',
          isPerOutput: true,
          unit: 'second',
          unitPriceUsd: 0.1,
          when: { resolution: '1080p' },
        },
      ],
      sourceUrl: 'https://fal.ai/models/alibaba/happy-wan/text-to-video',
    },
  ],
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
      rates: [
        {
          component: 'output',
          isPerOutput: true,
          unit: 'second',
          unitPriceUsd: 0.2,
          when: { resolution: '1080p' },
        },
      ],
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
      rates: [
        {
          component: 'output',
          isPerOutput: true,
          unit: 'second',
          unitPriceUsd: 0.2,
          when: { resolution: '1080p' },
        },
      ],
      sourceUrl: 'https://replicate.com/alibaba/happywan',
      verifiedAt: '2026-12-08T08:50:00Z',
    },
  ],
  qualityTier: 'high',
  recommendedFor: ['video'],
  sampleOutputs: [
    {
      category: 'VIDEO',
      cdnUrl: 'https://cdn.genfeed.test/ingredients/happywan-demo.mp4',
      createdAt: '2026-12-08T12:00:00Z',
      duration: 5,
      height: 1080,
      id: 'sample-1',
      modelKey: 'alibaba/happywan',
      prompt: 'Cinematic tracking shot of a neon-lit rain alley in Tokyo',
      thumbnailUrl: 'https://cdn.genfeed.test/ingredients/happywan-demo.webp',
      width: 1920,
    },
  ],
  slug: 'alibaba-happywan',
  speedTier: 'medium',
  supportsFeatures: [],
};

const falOffer = HAPPYWAN_DETAIL.providers[0];
const replicateOffer = HAPPYWAN_DETAIL.providers[1];
const MULTI_ENDPOINT_DETAIL: PublicModelDetail = {
  ...HAPPYWAN_DETAIL,
  providers: [
    falOffer,
    {
      ...falOffer,
      endpoint: 'alibaba/happy-wan/image-to-video',
      id: 'offer-fal-i2v',
      isCheapest: false,
    },
    {
      ...falOffer,
      endpoint: 'alibaba/happy-wan/reference-to-video',
      id: 'offer-fal-r2v',
      isCheapest: false,
    },
    replicateOffer,
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('/models/[slug] page', () => {
  it('generates X summary_large_image and OpenGraph metadata pointing to /og/models/[slug]', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({
          json: () => Promise.resolve(HAPPYWAN_DETAIL),
          ok: true,
        }),
      ),
    );

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'alibaba-happywan' }),
    });

    expect(metadata.title).toBe('HappyWan Pricing & Providers | Genfeed.ai');
    expect(metadata.twitter).toMatchObject({
      card: 'summary_large_image',
      images: ['https://genfeed.ai/og/models/alibaba-happywan'],
    });
    expect(metadata.openGraph?.images).toEqual([
      expect.objectContaining({
        height: 630,
        url: 'https://genfeed.ai/og/models/alibaba-happywan',
        width: 1200,
      }),
    ]);
  });

  it('lists a provider once and shows its endpoints inside that entry', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({
          json: () => Promise.resolve(MULTI_ENDPOINT_DETAIL),
          ok: true,
        }),
      ),
    );

    const element = await ModelDetailPage({
      params: Promise.resolve({ slug: 'alibaba-happywan' }),
    });
    render(element);

    const providerTabs = screen.getByRole('radiogroup', { name: 'Provider' });
    expect(
      [...providerTabs.querySelectorAll('[role="radio"]')].map(
        (tab) => tab.textContent,
      ),
    ).toEqual(['fal.ai', 'Replicate']);

    const table = screen.getByRole('table');
    const bodyRows = [...table.querySelectorAll('tbody tr')];
    expect(bodyRows).toHaveLength(2);
    expect(bodyRows[0]?.textContent).toContain('fal.ai');
    for (const endpoint of [
      'alibaba/happy-wan/text-to-video',
      'alibaba/happy-wan/image-to-video',
      'alibaba/happy-wan/reference-to-video',
    ]) {
      expect(bodyRows[0]?.textContent).toContain(endpoint);
    }
    expect(bodyRows[1]?.textContent).toContain('Replicate');
  });

  it('renders providers, promo status, price chart, and Share on X link', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({
          json: () => Promise.resolve(HAPPYWAN_DETAIL),
          ok: true,
        }),
      ),
    );

    const element = await ModelDetailPage({
      params: Promise.resolve({ slug: 'alibaba-happywan' }),
    });
    const { container } = render(element);

    expect(screen.getByRole('heading', { name: 'HappyWan' })).toBeTruthy();
    expect(screen.getByText('Best provider rate')).toBeTruthy();
    expect(screen.getByText('Provider spread')).toBeTruthy();
    expect(screen.getByText('Save 50% via fal.ai')).toBeTruthy();
    expect(screen.getByText('-50% promo')).toBeTruthy();
    expect(screen.queryByText(/Genfeed price/i)).toBeNull();
    expect(screen.queryByText(/Genfeed customer/i)).toBeNull();
    expect(screen.queryByText(/1\.5x/i)).toBeNull();
    expect(container.querySelector('select')).toBeNull();
    expect(
      screen.getByRole('combobox', { name: 'Select pricing tier' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('combobox', { name: 'Select history range' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('img', { name: 'Model price variation chart' }),
    ).toBeTruthy();
    const chartDots = container.querySelectorAll('[data-chart-dot]');
    expect(chartDots.length).toBeGreaterThan(0);
    for (const dot of chartDots) {
      expect(dot.className).toContain('rounded-full');
    }

    // Section tabs keep the page focused instead of one long scroll
    expect(screen.queryByText('Capabilities & specifications')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /Outputs/i }));
    expect(
      screen.getByRole('heading', { name: 'Public generated outputs' }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'Cinematic tracking shot of a neon-lit rain alley in Tokyo',
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /Price history/i }));
    expect(
      screen.getByRole('heading', {
        name: 'Detected price & promotion history',
      }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Specs' }));
    expect(
      screen.getByRole('heading', { name: 'Capabilities & specifications' }),
    ).toBeTruthy();

    const shareLink = screen.getByRole('link', { name: /Share on X/i });
    expect(shareLink.getAttribute('href')).toContain(
      'https://x.com/intent/tweet',
    );
    expect(shareLink.getAttribute('href')).toContain(
      encodeURIComponent('https://genfeed.ai/models/alibaba-happywan'),
    );
  });
});
