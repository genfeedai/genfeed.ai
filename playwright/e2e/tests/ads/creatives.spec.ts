import {
  AdsPlatform,
  type UnifiedAd,
  type UnifiedEntityResults,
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

const platform = AdsPlatform.META;
const IMAGE_HOST = 'https://ads-demo.example.com';

/** Name, colours, height, and what the ad did. No height: no picture. */
const DEMO_ADS = [
  ['Beach days', '#0ea5e9', '#fde68a', 1000, 412, 96_000, 2100, 61, 1480],
  ['Pack light', '#f97316', '#fecdd3', 800, 268, 51_000, 1500, 44, 1290],
  ['Weekend kit', '#16a34a', '#d9f99d', 1200, 190, 44_500, 610, 12, 340],
  ['City walk', '#6366f1', '#c7d2fe', 800, 144, 30_200, 420, undefined, 0],
  ['Night lights', '#111827', '#f472b6', 1100, 96, 18_800, 390, 9, 260],
  ['Rain ready', '#0f766e', '#99f6e4', 800, 71, 12_100, 88, 1, 25],
  ['Gift guide', '#b91c1c', '#fef3c7', 1000, 38, 9400, 210, 5, 190],
  ['Text only offer', '', '', 0, 12, 640, 60, undefined, 0],
] as const;

function poster(name: string, from: string, to: string, height: number) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="${height}" viewBox="0 0 800 ${height}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="800" height="${height}" fill="url(#g)"/><circle cx="560" cy="${height * 0.34}" r="170" fill="#fff" opacity=".28"/><rect x="70" y="${height * 0.56}" width="300" height="18" rx="9" fill="#fff" opacity=".7"/><text x="66" y="${height * 0.52}" font-family="Helvetica,Arial" font-size="84" font-weight="700" fill="#fff">${name}</text></svg>`;
}

const ADS: UnifiedAd[] = DEMO_ADS.map(([name, , , height], index) => ({
  adSetId: 'adset-1',
  creative: {
    body: `${name}: free delivery this week.`,
    imageUrl: height ? `${IMAGE_HOST}/${index}.svg` : undefined,
    title: name,
    videoId: index === 2 ? 'video-1' : undefined,
  },
  id: `ad${index}`,
  name,
  platform,
  status: index === 3 ? 'PAUSED' : 'ACTIVE',
}));

const RESULTS: UnifiedEntityResults[] = DEMO_ADS.map(
  ([, , , , spend, impressions, clicks, conversions, revenue], index) => ({
    entityId: `ad${index}`,
    insights: demoInsights({
      clicks,
      conversions,
      impressions,
      platform,
      reach: Math.round(impressions * 0.7),
      revenue: revenue || undefined,
      spend,
    }),
  }),
);

test.describe('ads creatives @core', () => {
  test.use({ memberRole: 'admin', navigateOnSetup: false });

  test('ranks the ads of the account by their results', async ({
    authenticatedPage: page,
  }, testInfo) => {
    const writes: string[] = [];
    let results = RESULTS;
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
    await page.route(`${IMAGE_HOST}/*.svg`, (route) => {
      const index = Number(
        new URL(route.request().url()).pathname.match(/\d+/)?.[0],
      );
      const [name, from, to, height] = DEMO_ADS[index];
      return route.fulfill({
        body: poster(name, from, to, height),
        contentType: 'image/svg+xml',
      });
    });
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
        const resource = url.pathname.split('/').at(-1);
        const ids = url.searchParams.get('adIds')?.split(',') ?? [];
        const answers: Record<string, unknown> = {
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
          ads: ADS.filter((ad) => ids.includes(ad.id)),
          results: url.searchParams.get('level') === 'ad' ? results : [],
        };
        await route.fulfill({ json: answers[resource ?? ''] ?? [] });
      },
    );

    await assertRouteLoads(page, brandPath('/ads/creatives'));
    const tiles = page.getByTestId(/^ads-creative-/);
    await expect(tiles).toHaveCount(DEMO_ADS.length);
    await expect(page.getByAltText('Creative for Beach days')).toBeVisible();
    await expect(page.getByTestId('ads-creative-ad0')).toContainText(
      'Spend €412.00',
    );
    await expect(
      page.getByTestId('desktop-sidebar-rail').getByRole('link', {
        name: 'Creatives',
      }),
    ).toBeVisible();
    await attachPageScreenshot(page, testInfo, 'ads-creatives');

    await page.getByRole('button', { name: 'Open Pack light' }).click();
    await expect(
      page.getByRole('link', { name: 'Open in Meta Ads Manager' }).last(),
    ).toBeVisible();
    await attachPageScreenshot(page, testInfo, 'ads-creative-open');

    // An ad without sales shows its return as missing, not as zero.
    await page.goto(`${brandPath('/ads/creatives')}?sort=roas`);
    await expect(page.getByTestId('ads-creative-ad3')).toContainText('ROAS —');

    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto(brandPath('/ads/creatives'));
    await expect(page.getByAltText('Creative for Beach days')).toBeVisible();
    await attachPageScreenshot(page, testInfo, 'ads-creatives-phone');

    results = [];
    await page.setViewportSize({ height: 720, width: 1280 });
    await page.goto(brandPath('/ads/creatives'));
    await expect(page.getByText('No ads ran in these dates')).toBeVisible();
    await attachPageScreenshot(page, testInfo, 'ads-creatives-empty');
    expect(writes).toEqual([]);
    await expectNoErrorOverlay(page);
  });
});
