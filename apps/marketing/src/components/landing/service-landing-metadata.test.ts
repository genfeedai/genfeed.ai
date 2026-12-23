import { metadata } from '@helpers/media/metadata/metadata.helper';
import { createServiceLandingMetadata } from '@web-components/landing/service-landing-metadata';
import { serviceLandingConfigs } from '@web-components/landing/service-landings.data';
import { describe, expect, it } from 'vitest';

describe('service landing share images', () => {
  it.each([
    'founder-content',
    'x',
    'linkedin',
    'instagram',
    'tiktok',
    'threads',
    'facebook',
    'pinterest',
  ])('positions /%s as an agent product in social shares', (slug) => {
    const config = serviceLandingConfigs.find(
      (landing) => landing.slug === slug,
    );
    if (!config) throw new Error(`Missing landing configuration for ${slug}`);
    const result = createServiceLandingMetadata(config);
    expect(result.title).toMatch(/agent/i);
    expect(result.description).toMatch(/agent/i);
    expect(result.description).not.toMatch(/service|book a call|retainer/i);
    expect(result.alternates?.canonical).toBe(`/${slug}`);
  });

  it('publishes the launch page at /launch with its own share image', () => {
    const config = serviceLandingConfigs.find(
      (landing) => landing.slug === 'launch',
    );
    if (!config) throw new Error('Missing landing configuration for launch');
    const result = createServiceLandingMetadata(config);

    expect(result.alternates?.canonical).toBe('/launch');
    expect(result.openGraph?.images).toEqual([
      expect.objectContaining({ url: `${metadata.url}/og/launch?v=giants-1` }),
    ]);
  });

  it('keeps only the headline test pages out of search results', () => {
    const hiddenSlugs = serviceLandingConfigs
      .filter((config) => createServiceLandingMetadata(config).robots)
      .map((config) => config.slug);

    expect(hiddenSlugs).toEqual(['grow-your-audience', 'show-up-every-day']);
    for (const slug of hiddenSlugs) {
      const config = serviceLandingConfigs.find((item) => item.slug === slug);
      if (!config) throw new Error(`Missing landing configuration for ${slug}`);
      expect(createServiceLandingMetadata(config).robots).toEqual({
        follow: true,
        index: false,
      });
    }
  });

  it.each(serviceLandingConfigs)(
    'gives $slug the correct complete OG and Twitter image',
    (config) => {
      const result = createServiceLandingMetadata(config);
      const images = [
        {
          alt: config.metaTitle,
          height: 630,
          type: 'image/png',
          url: `${metadata.url}/og/${config.slug}?v=giants-1`,
          width: 1200,
        },
      ];

      expect(result.openGraph?.images).toEqual(images);
      expect(result.twitter?.images).toEqual(images);
      expect(result.openGraph?.url).toBe(`${metadata.url}/${config.slug}`);
    },
  );
});
