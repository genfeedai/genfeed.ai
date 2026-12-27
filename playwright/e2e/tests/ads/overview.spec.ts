import {
  AdsPlatform,
  type UnifiedEntityResults,
  type UnifiedInsights,
} from '@genfeedai/contracts/interfaces';
import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import { expect, test } from '../../fixtures/auth.fixture';
import {
  attachPageScreenshot,
  demoInsights,
  mockAdsLogins,
} from '../../utils/ads-mocks';
import { brandPath } from '../../utils/app-chrome';
import { assertRouteLoads } from '../../utils/app-page-sweep';
import { expectNoErrorOverlay } from '../../utils/route-assertions';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Name and average spend per day of each demo account. */
const DEMO_ACCOUNTS: Partial<Record<AdsPlatform, [string, number]>> = {
  [AdsPlatform.GOOGLE]: ['Demo search', 31],
  [AdsPlatform.META]: ['Demo shop', 46],
  [AdsPlatform.TIKTOK]: ['Demo videos', 22],
};

/** Name, colours, views and clicks. */
const DEMO_ADS = [
  ['Beach days', '#0ea5e9', '#fde68a', 48_000, 1980],
  ['Pack light', '#f97316', '#fecdd3', 26_000, 840],
  ['Weekend kit', '#16a34a', '#d9f99d', 21_000, 430],
  ['Rain ready', '#0f766e', '#99f6e4', 18_000, 95],
] as const;

function swatch(from: string, to: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="80" height="80" fill="url(#g)"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function dailyResults(
  platform: AdsPlatform,
  since: string,
  until: string,
): UnifiedInsights[] {
  const [, average] = DEMO_ACCOUNTS[platform] ?? ['', 0];
  const days = (Date.parse(until) - Date.parse(since)) / DAY_MS + 1;
  return Array.from({ length: days }, (_, index) => {
    const day = new Date(Date.parse(since) + index * DAY_MS)
      .toISOString()
      .slice(0, 10);
    const spend = Math.round(
      average * (0.8 + index / 60 + Math.sin(index * 0.9 + average) / 6),
    );
    return demoInsights({
      clicks: Math.round(spend * 2.7),
      dateStart: day,
      dateStop: day,
      impressions: spend * 118,
      platform,
      spend,
    });
  });
}

function results(
  platform: AdsPlatform,
  level: string | null,
  since: string,
): UnifiedEntityResults[] {
  const [, average] = DEMO_ACCOUNTS[platform] ?? ['', 0];
  if (level === 'ad')
    return platform === AdsPlatform.META
      ? DEMO_ADS.map(([, , , impressions, clicks], index) => ({
          entityId: `ad${index}`,
          insights: demoInsights({
            clicks,
            impressions,
            platform,
            spend: 420 - index * 90,
          }),
        }))
      : [];
  // The current period starts at most 31 days ago.
  const isCurrent = Date.now() - Date.parse(since) < 32 * DAY_MS;
  const spend = average * (isCurrent ? 30 : 25);
  return [
    {
      entityId: `${platform}-campaign`,
      insights: demoInsights({
        clicks: Math.round(spend * (isCurrent ? 2.7 : 2.5)),
        conversions: Math.round(spend / 11),
        impressions: spend * 118,
        platform,
        revenue: spend * (isCurrent ? 3.4 : 3),
        spend,
      }),
    },
  ];
}

test.describe('ads overview @core', () => {
  test.use({
    memberRole: 'admin',
    navigateOnSetup: false,
    viewport: { height: 1500, width: 1440 },
  });

  test('adds up the ad accounts of every platform', async ({
    authenticatedPage: page,
  }, testInfo) => {
    const writes: string[] = [];
    await mockAdsLogins(
      page,
      ['facebook', 'google_ads', 'tiktok_ads'].map((platform) => ({
        adsCapability: 'ok',
        adsEditCapability: 'ok',
        id: `${platform}-login`,
        isConnected: true,
        label: `Demo ${platform}`,
        platform,
      })),
    );
    await page.route(
      createPlaywrightMockApiRoutePattern('ads/.*'),
      async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() !== 'GET') {
          writes.push(request.url());
          await route.abort();
          return;
        }
        const [name, resource] = url.pathname.split('/').slice(-2);
        const platform = Object.values(AdsPlatform).find(
          (item) => item === name,
        );
        if (!platform) {
          await route.fulfill({ json: [] });
          return;
        }
        const query = url.searchParams;
        const since = query.get('since') ?? '';
        const answers: Record<string, unknown> = {
          accounts: [
            {
              currency: 'EUR',
              id: `${platform}-demo`,
              name: DEMO_ACCOUNTS[platform]?.[0],
              platform,
              status: 'ACTIVE',
              timezone: 'Europe/Paris',
            },
          ],
          ads: DEMO_ADS.map(([title, from, to], index) => ({
            adSetId: 'adset-1',
            creative: { imageUrl: swatch(from, to), title },
            id: `ad${index}`,
            name: title,
            platform,
            status: 'ACTIVE',
          })).filter(({ id }) => query.get('adIds')?.split(',').includes(id)),
          daily: dailyResults(platform, since, query.get('until') ?? ''),
          results: results(platform, query.get('level'), since),
        };
        await route.fulfill({ json: answers[resource] ?? [] });
      },
    );

    await assertRouteLoads(page, brandPath('/ads/overview'));
    await expect(page.getByText('€2,970.00')).toBeVisible();
    await expect(
      page.getByTestId('metric-card').filter({ hasText: 'Spend' }),
    ).toContainText('+20%');
    await expect(
      page.getByRole('link', { name: 'Open Beach days in Creatives' }),
    ).toBeVisible();
    await expect(
      page.getByTestId('desktop-sidebar-rail').getByRole('link', {
        name: 'Overview',
      }),
    ).toBeVisible();
    // The bars grow in; the last day ends where the chart does.
    await expect
      .poll(() =>
        page
          .locator('.recharts-surface:has(.recharts-bar)')
          .first()
          .evaluate((chart) => {
            const right = (selector: string) =>
              Math.max(
                ...Array.from(
                  chart.querySelectorAll(selector),
                  (part) => part.getBoundingClientRect().right,
                ),
              );
            return (
              right('.recharts-cartesian-grid') -
              right('.recharts-bar-rectangle path')
            );
          }),
      )
      .toBeLessThan(15);
    await attachPageScreenshot(page, testInfo, 'ads-overview');

    await page
      .getByRole('link', { name: 'Open the campaigns of Demo search' })
      .click();
    await expect(page).toHaveURL(
      /\/ads\/campaigns\?.*account=google-demo.*credential=google_ads-login/,
    );
    expect(writes).toEqual([]);
    await expectNoErrorOverlay(page);
  });
});
