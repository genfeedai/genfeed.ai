import { assertSourceHasExport } from '@shared/pages/sourceContractTestUtils';
import { Suspense } from 'react';
import { describe, expect, it, vi } from 'vitest';
import BrandPlatformHomePage from './page';

vi.mock('./PlatformHomeRoute', () => ({
  default: () => null,
}));

assertSourceHasExport(
  'app/(protected)/[orgSlug]/[brandSlug]/platforms/[platform]/page.tsx',
);

describe('BrandPlatformHomePage', () => {
  it('wraps PlatformHomeRoute in a Suspense boundary for Cache Components', () => {
    const element = BrandPlatformHomePage({
      params: Promise.resolve({
        brandSlug: 'brand',
        orgSlug: 'org',
        platform: 'youtube',
      }),
    });

    expect(element.type).toBe(Suspense);
  });
});
