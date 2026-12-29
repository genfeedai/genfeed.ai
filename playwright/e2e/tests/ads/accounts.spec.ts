import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import { expect, test } from '../../fixtures/auth.fixture';
import { attachPageScreenshot, mockAdsLogins } from '../../utils/ads-mocks';
import { brandPath } from '../../utils/app-chrome';
import { assertRouteLoads } from '../../utils/app-page-sweep';
import { expectNoErrorOverlay } from '../../utils/route-assertions';

const login = (platform: string, label: string, isConnected = true) => ({
  adsCapability: 'ok',
  adsEditCapability: 'ok',
  id: `${platform}-login`,
  isConnected,
  label,
  platform,
});

const account = (
  platform: AdsPlatform,
  id: string,
  name: string,
  status: string,
) => ({
  currency: 'EUR',
  id,
  name,
  platform,
  status,
  timezone: 'Europe/Paris',
});

const ACCOUNTS: Record<string, unknown[]> = {
  google: [account(AdsPlatform.GOOGLE, 'demo-search', 'Demo search', 'ACTIVE')],
  meta: [
    account(AdsPlatform.META, 'act_demo', 'Demo shop', '1'),
    account(AdsPlatform.META, 'act_outlet', 'Demo outlet', '3'),
  ],
};

test.describe('ads accounts @core', () => {
  test.use({ memberRole: 'admin', navigateOnSetup: false });

  test('shows which ad connections work and what they reach', async ({
    authenticatedPage: page,
  }, testInfo) => {
    const writes: string[] = [];
    await mockAdsLogins(page, [
      login('facebook', 'Demo Facebook'),
      login('google_ads', 'Demo Google'),
      login('tiktok_ads', 'Demo TikTok', false),
      login('x_ads', 'Demo X'),
    ]);
    await page.route(
      createPlaywrightMockApiRoutePattern('ads/.*'),
      async (route) => {
        const request = route.request();
        if (request.method() !== 'GET') {
          writes.push(request.url());
          await route.abort();
          return;
        }
        const platform = new URL(request.url()).pathname.split('/').at(-2);
        const accounts = ACCOUNTS[platform ?? ''];
        await route.fulfill(
          accounts ? { json: accounts } : { json: {}, status: 403 },
        );
      },
    );

    await page.setViewportSize({ height: 960, width: 1280 });
    await assertRouteLoads(page, brandPath('/ads/accounts'));
    const facebook = page.getByTestId('ads-connection-facebook-login');
    await expect(facebook).toContainText('Working');
    await expect(facebook).toContainText('Payment due');
    await expect(
      page.getByTestId('ads-connection-google_ads-login'),
    ).toContainText('Demo search');
    await expect(
      page.getByTestId('ads-connection-tiktok_ads-login'),
    ).toContainText('Disconnected');
    await expect(page.getByTestId('ads-connection-x_ads-login')).toContainText(
      'Not working',
      { timeout: 20_000 },
    );
    await expect(
      page.getByRole('link', { exact: true, name: 'Connect' }),
    ).toBeVisible();
    await attachPageScreenshot(page, testInfo, 'ads-accounts');

    await page.setViewportSize({ height: 844, width: 390 });
    await attachPageScreenshot(page, testInfo, 'ads-accounts-phone');
    expect(writes).toEqual([]);
    await expectNoErrorOverlay(page);
  });
});
