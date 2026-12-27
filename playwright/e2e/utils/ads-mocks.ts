import type { UnifiedInsights } from '@genfeedai/contracts/interfaces';
import type { Page, TestInfo } from '@playwright/test';
import { playwrightApiEndpoint } from '../config/environment';
import { buildProtectedAppBootstrapPayload } from './api-interceptor';

/** Connects the test brand to these ad logins. */
export async function mockAdsLogins(
  page: Page,
  credentials: Record<string, unknown>[],
): Promise<void> {
  const bootstrap = buildProtectedAppBootstrapPayload();
  const brand = { ...bootstrap.brands[0], credentials };
  await page.route(`${playwrightApiEndpoint}/auth/bootstrap**`, (route) =>
    route.fulfill({ json: { ...bootstrap, brands: [brand] } }),
  );
  await page.route(`${playwrightApiEndpoint}/users/me/brands**`, (route) =>
    route.fulfill({
      json: { data: [{ attributes: brand, id: brand.id, type: 'brands' }] },
    }),
  );
}

/** One result with the rates its own counts give. */
export function demoInsights({
  clicks = 0,
  conversions,
  impressions = 0,
  platform,
  revenue,
  spend = 0,
  ...rest
}: Partial<UnifiedInsights> &
  Pick<UnifiedInsights, 'platform'>): UnifiedInsights {
  return {
    clicks,
    conversions,
    cpa: conversions ? spend / conversions : undefined,
    cpc: clicks ? spend / clicks : 0,
    cpm: impressions ? (spend / impressions) * 1000 : 0,
    ctr: impressions ? (clicks / impressions) * 100 : 0,
    dateStart: '2026-01-01',
    dateStop: '2026-01-30',
    impressions,
    platform,
    revenue,
    roas: revenue === undefined ? undefined : revenue / spend,
    spend,
    ...rest,
  };
}

/** Attaches the page as it looks, without the Next.js dev badge. */
export async function attachPageScreenshot(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  await testInfo.attach(name, {
    body: await page.screenshot({
      style: 'nextjs-portal { display: none; }',
    }),
    contentType: 'image/png',
  });
}
