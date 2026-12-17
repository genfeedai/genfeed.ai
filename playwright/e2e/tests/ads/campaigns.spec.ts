import type {
  AdsCapability,
  UnifiedInsights,
} from '@genfeedai/contracts/interfaces';
import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import type { Page, TestInfo } from '@playwright/test';
import {
  createPlaywrightMockApiRoutePattern,
  playwrightApiEndpoint,
} from '../../config/environment';
import { expect, test } from '../../fixtures/auth.fixture';
import { buildProtectedAppBootstrapPayload } from '../../utils/api-interceptor';
import { brandPath } from '../../utils/app-chrome';
import { assertRouteLoads } from '../../utils/app-page-sweep';
import { expectNoErrorOverlay } from '../../utils/route-assertions';

const platform = AdsPlatform.META;

const insights = (overrides: Partial<UnifiedInsights>): UnifiedInsights => ({
  clicks: 0,
  cpc: 0,
  cpm: 0,
  ctr: 0,
  dateStart: '2026-01-01',
  dateStop: '2026-01-30',
  impressions: 0,
  platform,
  spend: 0,
  ...overrides,
});

const SUMMER = insights({
  clicks: 240,
  conversions: 12,
  cpc: 0.5,
  cpm: 10,
  ctr: 2,
  impressions: 12_000,
  revenue: 360,
  roas: 3,
  spend: 120,
});

const ACCOUNTS = [
  {
    currency: 'EUR',
    id: 'act_demo',
    name: 'Demo shop',
    platform,
    status: '1',
    timezone: 'Europe/Paris',
  },
];

const LISTS: Record<string, unknown[]> = {
  accounts: ACCOUNTS,
  ads: [
    {
      adSetId: 'adset-1',
      creative: { body: 'Pack light this year.', title: 'Beach days' },
      id: 'ad-1',
      name: 'Beach video',
      platform,
      status: 'ACTIVE',
    },
  ],
  adsets: [
    {
      campaignId: 'campaign-1',
      dailyBudget: 15,
      id: 'adset-1',
      name: 'Parents',
      platform,
      status: 'ACTIVE',
    },
  ],
  campaigns: [
    {
      dailyBudget: 25,
      id: 'campaign-1',
      name: 'Summer sale',
      objective: 'OUTCOME_SALES',
      platform,
      status: 'ACTIVE',
    },
    {
      id: 'campaign-2',
      name: 'Winter launch',
      objective: 'OUTCOME_TRAFFIC',
      platform,
      status: 'PAUSED',
    },
  ],
};

const RESULTS: Record<string, unknown[]> = {
  ad: [{ entityId: 'ad-1', insights: SUMMER }],
  adset: [{ entityId: 'adset-1', insights: SUMMER }],
  campaign: [{ entityId: 'campaign-1', insights: SUMMER }],
};

/** Serves one ad account and returns every request that was not a read. */
async function mockAdsManager(
  page: Page,
  adsCapability?: AdsCapability,
): Promise<{ reads: URL[]; writes: string[] }> {
  const reads: URL[] = [];
  const writes: string[] = [];
  const bootstrap = buildProtectedAppBootstrapPayload();
  const brand = {
    ...bootstrap.brands[0],
    credentials: adsCapability
      ? [
          {
            adsCapability,
            adsEditCapability: adsCapability,
            id: 'facebook-login',
            isConnected: true,
            label: 'Demo Facebook',
            platform: 'facebook',
          },
        ]
      : [],
  };
  await page.route(`${playwrightApiEndpoint}/auth/bootstrap**`, (route) =>
    route.fulfill({ json: { ...bootstrap, brands: [brand] } }),
  );
  await page.route(`${playwrightApiEndpoint}/users/me/brands**`, (route) =>
    route.fulfill({
      json: { data: [{ attributes: brand, id: brand.id, type: 'brands' }] },
    }),
  );
  await page.route(
    createPlaywrightMockApiRoutePattern('ads/.*'),
    async (route) => {
      const request = route.request();
      if (request.method() !== 'GET') {
        writes.push(request.url());
        await route.abort();
        return;
      }
      const url = new URL(request.url());
      reads.push(url);
      const resource = url.pathname.split('/').at(-1) ?? '';
      await route.fulfill({
        json:
          resource === 'results'
            ? (RESULTS[url.searchParams.get('level') ?? ''] ?? [])
            : (LISTS[resource] ?? []),
      });
    },
  );
  return { reads, writes };
}

/** The totals count up; they match the only row with results once settled. */
async function expectSettledTotals(page: Page): Promise<void> {
  await expect(page.getByText('240', { exact: true })).toHaveCount(2);
  await expect(page.getByText('12', { exact: true })).toHaveCount(2);
}

async function attachScreenshot(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  await testInfo.attach(name, {
    // The Next.js dev badge is not part of the page.
    body: await page.screenshot({
      style: 'nextjs-portal { display: none; }',
    }),
    contentType: 'image/png',
  });
}

test.describe('ads campaigns @core', () => {
  test.use({ memberRole: 'admin' });

  test.use({ navigateOnSetup: false });

  test('opens a campaign down to its ads, with results at each level', async ({
    authenticatedPage: page,
  }, testInfo) => {
    const { reads, writes } = await mockAdsManager(page, 'ok');
    await assertRouteLoads(page, brandPath('/ads/campaigns'));

    const summer = page.getByRole('row', { name: /Summer sale/ });
    await expect(summer).toContainText('€25.00 a day');
    await expect(summer).toContainText('€120.00');
    await expect(
      page.getByRole('row', { name: /Winter launch/ }),
    ).toContainText('Set on ad sets');
    await expect(
      page.getByTestId('desktop-sidebar-rail').getByTestId('sidebar-shell'),
    ).toHaveAttribute('data-shell-current-app', 'ads');
    await expectSettledTotals(page);
    await attachScreenshot(page, testInfo, 'ads-campaigns');

    await page
      .getByRole('link', { exact: true, name: 'Open ad sets in Summer sale' })
      .click();
    await expect(page).toHaveURL(/[?&]campaign=campaign-1/);
    await expect(page.getByRole('row', { name: /Parents/ })).toContainText(
      '€15.00 a day',
    );

    await page
      .getByRole('link', { exact: true, name: 'Open ads in Parents' })
      .click();
    await expect(page).toHaveURL(/[?&]adset=adset-1/);
    await expect(page.getByRole('row', { name: /Beach video/ })).toContainText(
      '€120.00',
    );
    await expectSettledTotals(page);
    await attachScreenshot(page, testInfo, 'ads-ads');

    await page.getByRole('link', { exact: true, name: 'Demo shop' }).click();
    await expect(
      page.getByRole('row', { name: /Winter launch/ }),
    ).toBeVisible();

    // Every read names the login it was made with, so no other one can answer.
    expect(
      reads.filter(
        (url) => url.searchParams.get('credentialId') !== 'facebook-login',
      ),
    ).toEqual([]);
    expect(writes).toEqual([]);
    await expectNoErrorOverlay(page);
  });

  test('edits a budget and pauses a campaign, each after a confirmation', async ({
    authenticatedPage: page,
  }, testInfo) => {
    await mockAdsManager(page, 'ok');
    const changes: unknown[] = [];
    let summer = { ...LISTS.campaigns[0] };
    // Registered last, so it answers for the campaigns alone.
    await page.route(
      createPlaywrightMockApiRoutePattern('ads/meta/campaigns.*'),
      async (route) => {
        const request = route.request();
        if (request.method() === 'PUT') {
          const { adAccountId, credentialId, ...change } =
            request.postDataJSON();
          changes.push({ adAccountId, change, credentialId });
          summer = { ...summer, ...change };
          await route.fulfill({
            json: { applied: change, id: 'campaign-1', record: summer },
          });
          return;
        }
        await route.fulfill({ json: [summer, LISTS.campaigns[1]] });
      },
    );
    await assertRouteLoads(page, brandPath('/ads/campaigns'));
    const row = page.getByRole('row', { name: /Summer sale/ });
    await row.getByText('Active', { exact: true }).click();
    await expect(
      page.getByRole('button', { exact: true, name: 'Pause' }),
    ).toBeVisible();
    await attachScreenshot(page, testInfo, 'ads-actions');

    await page.getByRole('button', { exact: true, name: 'Edit' }).click();
    const editor = page.getByRole('dialog', { name: 'Edit Summer sale' });
    await editor.getByLabel(/Daily budget/).fill('40');
    await attachScreenshot(page, testInfo, 'ads-edit');
    await editor.getByRole('button', { name: 'Review changes' }).click();
    await expect(
      page.getByText('Daily budget: €25.00 to €40.00.'),
    ).toBeVisible();
    await attachScreenshot(page, testInfo, 'ads-edit-confirm');

    // Going back keeps the edit, and nothing has been sent.
    await page.getByRole('button', { exact: true, name: 'Back' }).click();
    await expect(editor.getByLabel(/Daily budget/)).toHaveValue('40');
    expect(changes).toEqual([]);
    await editor.getByRole('button', { name: 'Review changes' }).click();
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(editor).toBeHidden();
    await expect(row).toContainText('€40.00 a day');

    await page.getByRole('button', { exact: true, name: 'Pause' }).click();
    await expect(page.getByText('Pause Summer sale?')).toBeVisible();
    await attachScreenshot(page, testInfo, 'ads-pause-confirm');
    await page
      .getByRole('dialog', { name: 'Pause Summer sale?' })
      .getByRole('button', { exact: true, name: 'Pause' })
      .click();
    await expect(row).toContainText('Paused');

    const account = {
      adAccountId: 'act_demo',
      credentialId: 'facebook-login',
    };
    expect(changes).toEqual([
      { ...account, change: { dailyBudget: 40 } },
      { ...account, change: { status: 'PAUSED' } },
    ]);
    await expectNoErrorOverlay(page);
  });

  test('asks to reconnect when Facebook gave no ads access', async ({
    authenticatedPage: page,
  }, testInfo) => {
    const { reads } = await mockAdsManager(page, 'reconnect');
    await assertRouteLoads(page, brandPath('/ads/campaigns'));
    await expect(
      page.getByText('Facebook is connected, but without ads access'),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { exact: true, name: 'Reconnect Facebook' }),
    ).toBeVisible();
    expect(reads).toEqual([]);
    await attachScreenshot(page, testInfo, 'ads-no-permission');
  });

  test('offers to connect Facebook when nothing is connected', async ({
    authenticatedPage: page,
  }) => {
    const { reads } = await mockAdsManager(page);
    await assertRouteLoads(page, brandPath('/ads/campaigns'));
    await page
      .getByRole('button', { exact: true, name: 'Connect Facebook' })
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(reads).toEqual([]);
  });
});
