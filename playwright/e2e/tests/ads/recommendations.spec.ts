import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { AdsPlatform } from '@genfeedai/contracts/interfaces';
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

const platform = AdsPlatform.META;
const status = 'ACTIVE';

const ADS = [
  { adSetId: 'set-1', id: 'ad1', name: 'Rainy day', platform, status },
  { adSetId: 'set-2', id: 'ad2', name: 'Old logo', platform, status },
];
const RESULTS: Record<string, unknown[]> = {
  ad: [
    ['ad1', 90, 9000, 150, 54],
    ['ad2', 35, 8000, 40, undefined],
    ['ad3', 300, 40_000, 1400, 1200],
  ].map(([entityId, spend, impressions, clicks, revenue]) => ({
    entityId,
    insights: demoInsights({
      clicks: Number(clicks),
      impressions: Number(impressions),
      platform,
      revenue: revenue === undefined ? undefined : Number(revenue),
      spend: Number(spend),
    }),
  })),
  adset: [
    ['set-1', 280, 1120],
    ['set-2', 175, 122.5],
  ].map(([entityId, spend, revenue]) => ({
    entityId,
    insights: demoInsights({
      clicks: 500,
      impressions: 20_000,
      platform,
      revenue: Number(revenue),
      spend: Number(spend),
    }),
  })),
  campaign: [],
};

test.describe('ads recommendations @core', () => {
  test.use({ memberRole: 'admin', navigateOnSetup: false });

  test('says these pages work with Facebook ads when only Google Ads is connected', async ({
    authenticatedPage: page,
  }, testInfo) => {
    await mockAdsLogins(page, [
      {
        adsCapability: 'ok',
        adsEditCapability: 'ok',
        id: 'google-login',
        isConnected: true,
        label: 'Demo Google Ads',
        platform: 'google_ads',
      },
    ]);
    for (const route of [
      APP_ROUTES.ADS.RECOMMENDATIONS,
      APP_ROUTES.ADS.CREATE,
    ]) {
      await assertRouteLoads(page, brandPath(route));
      await expect(
        page.getByText('Connect Facebook to use this page'),
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Connect Facebook' }),
      ).toBeVisible();
    }
    await attachPageScreenshot(page, testInfo, 'ads-create-google-only');
    await expectNoErrorOverlay(page);
  });

  test('raises a budget after showing both amounts', async ({
    authenticatedPage: page,
  }, testInfo) => {
    let parentsBudget = 40;
    const writes: unknown[] = [];
    await mockAdsLogins(page, [
      {
        adsCapability: 'ok',
        adsEditCapability: 'ok',
        id: 'facebook-login',
        isConnected: true,
        label: 'Demo Facebook',
        platform: 'facebook',
      },
    ]);
    await page.route(
      createPlaywrightMockApiRoutePattern('ads/.*'),
      async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() !== 'GET') {
          writes.push([url.pathname.split('/').at(-1), request.postDataJSON()]);
          parentsBudget = 48;
          await route.fulfill({ json: { id: 'set-1', record: null } });
          return;
        }
        const adSet = { campaignId: 'campaign-1', platform, status };
        const lists: Record<string, unknown> = {
          accounts: [
            {
              currency: 'EUR',
              id: 'act_demo',
              name: 'Demo shop',
              platform,
              status: '1',
              timezone: 'Europe/Paris',
            },
          ],
          ads: ADS,
          adsets: [
            {
              ...adSet,
              dailyBudget: parentsBudget,
              id: 'set-1',
              name: 'Parents',
            },
            { ...adSet, dailyBudget: 25, id: 'set-2', name: 'Students' },
          ],
          campaigns: [
            {
              id: 'campaign-1',
              name: 'Summer sale',
              objective: 'OUTCOME_SALES',
              platform,
              status,
            },
          ],
          results: RESULTS[url.searchParams.get('level') ?? ''],
        };
        await route.fulfill({
          json: lists[url.pathname.split('/').at(-1) ?? ''] ?? [],
        });
      },
    );

    await page.setViewportSize({ height: 800, width: 1280 });
    await assertRouteLoads(page, brandPath('/ads/recommendations'));
    const raise = page.getByRole('button', {
      name: 'Raise to €48.00 a day: Parents',
    });
    await expect(raise).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Lower to €20.00 a day: Students' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Pause: Old logo' }),
    ).toBeVisible();
    await attachPageScreenshot(page, testInfo, 'ads-recommendations');

    await page.setViewportSize({ height: 844, width: 390 });
    await attachPageScreenshot(page, testInfo, 'ads-recommendations-phone');
    await page.setViewportSize({ height: 800, width: 1280 });

    await raise.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Daily budget: €40.00 to €48.00.');
    await attachPageScreenshot(page, testInfo, 'ads-recommendations-confirm');
    expect(writes).toEqual([]);

    await dialog.getByRole('button', { name: 'Raise budget' }).click();
    await expect(raise).toHaveCount(0);
    expect(writes).toEqual([
      [
        'set-1',
        {
          adAccountId: 'act_demo',
          credentialId: 'facebook-login',
          dailyBudget: 48,
          expected: { dailyBudget: 40 },
        },
      ],
    ]);
    await expectNoErrorOverlay(page);
  });
});
