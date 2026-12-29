import type { Locator, Page, TestInfo } from '@playwright/test';
import {
  mockActiveSubscription,
  mockAdsDiscovery,
  mockAdsResearchResults,
  mockAnalyticsData,
  mockDiscoveryDeskFollowingFeed,
  mockOutlierLibrary,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { buildProtectedAppBootstrapPayload } from '../../utils/api-interceptor';
import { chooseFilterOption, openFilterFacet } from '../../utils/filter-menu';
import {
  assertNoErrorBoundaryFallback,
  assertRouteRenders,
} from '../../utils/route-assertions';

/**
 * Deep interaction E2E coverage for the Discovery surface.
 *
 * Exercises the Signal Desk (`/discovery/feed`: search, refresh, source
 * tabs) and the Ads page (`/discovery/ads`: search, refresh, platform filter).
 *
 * Every navigated route goes through `assertRouteRenders`, which fails on an
 * HTTP error status, a framework error overlay, an application ErrorBoundary
 * fallback, or a blank body — so a retired route with no page can no longer
 * pass by accident. Interactions require their controls to be visible (no
 * best-effort `tryClick`/`assertHealthy` skipping) and assert an observable
 * result: URL/query state, the clicked tab's `data-state`, or which mocked
 * rows are actually visible.
 *
 * #4317 (closes #4299) hard-retired /discovery/socials, /discovery/following,
 * /discovery/discovery, /discovery/[platform], and
 * /discovery/ads/{google,meta,tiktok,x} with no redirects — the interactions
 * that only exercised those routes were deleted rather than rewritten; the
 * Desk source-tab test below covers the same "switch between sources /
 * platforms" intent against the routes that replaced them.
 *
 * Functional tab interactions use ordinary pointer clicks (#5400 fixed
 * SectionTopbar so the Desk's tab row wraps instead of collapsing to 0px
 * under the workspace-inspector rail at 1280px). Keyboard operability of
 * the same tabs is covered separately below by a dedicated,
 * explicitly-named accessibility test.
 */

async function captureEvidence(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path, fullPage: true });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

const BASE = '/test-org/brand-1/discovery';

test.describe('Discovery — deep interactions', () => {
  test.setTimeout(90_000);

  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockAnalyticsData(authenticatedPage);
  });

  test('partial source failure keeps followed findings available on mobile', async ({
    authenticatedPage: page,
  }, testInfo) => {
    await mockDiscoveryDeskFollowingFeed(page);
    await page.route('**/v1/trends/content?**', (route) =>
      route.fulfill({
        status: 500,
        json: { errors: [{ title: 'Source unavailable' }] },
      }),
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await assertRouteRenders(page, `${BASE}/feed`);
    const inlineError = page
      .getByRole('alert', { includeHidden: true })
      .filter({ hasText: 'A discovery source is unavailable' });
    await expect(inlineError).toBeAttached();
    const debugDialog = page.getByRole('dialog', { name: 'Request failed' });
    if (await debugDialog.isVisible())
      await debugDialog
        .getByRole('button', { name: 'Close', exact: true })
        .click();
    await expect(inlineError).toBeVisible();
    await expect(page.getByText('Creator collab teaser')).toBeVisible();
    await expect(page.getByTestId('empty-state')).toHaveCount(0);
    await captureEvidence(page, testInfo, 'discovery-partial-source-mobile');
  });

  test('Desk renders, search filters visible rows, and refresh re-fetches', async ({
    authenticatedPage,
  }, testInfo) => {
    await mockDiscoveryDeskFollowingFeed(authenticatedPage);
    await authenticatedPage.clock.install();

    await assertRouteRenders(authenticatedPage, `${BASE}/feed`);

    await expect(
      authenticatedPage.getByText('Workflow demo clip'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Creator collab teaser'),
    ).toBeVisible();

    const search = authenticatedPage.getByPlaceholder('Search signals');
    await expect(search).toBeVisible();
    await search.fill('workflow');

    await expect(
      authenticatedPage.getByText('Workflow demo clip'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Creator collab teaser'),
    ).toBeHidden();

    await search.fill('');
    await search.press('Escape');
    await expect(
      authenticatedPage.getByText('Creator collab teaser'),
    ).toBeVisible();

    const refreshButton = authenticatedPage.getByRole('button', {
      name: 'Refresh',
    });
    await expect(refreshButton).toBeVisible();
    const refetched = authenticatedPage.waitForResponse(
      (response) =>
        response.url().includes('/trends/content') &&
        response.request().method() === 'GET',
    );
    await refreshButton.click();
    await refetched;

    await assertNoErrorBoundaryFallback(authenticatedPage, `${BASE}/feed`);
    await captureEvidence(authenticatedPage, testInfo, 'discovery-feed');
  });

  test('Desk Source filter narrows visible rows and updates the URL', async ({
    authenticatedPage,
  }, testInfo) => {
    await mockDiscoveryDeskFollowingFeed(authenticatedPage);

    await assertRouteRenders(authenticatedPage, `${BASE}/feed`);

    await expect(
      authenticatedPage.getByText('Workflow demo clip'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Creator collab teaser'),
    ).toBeVisible();

    // The source tab strip lives in the one nested Filters menu.
    await expect(authenticatedPage.getByRole('tab')).toHaveCount(0);
    const chooseSource = async (name: RegExp) => {
      await chooseFilterOption(authenticatedPage, 'Source', name);
    };

    await chooseSource(/^Public trends/);
    await expect(authenticatedPage).toHaveURL(/source=trends/);
    await expect(
      authenticatedPage.getByText('Workflow demo clip'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Creator collab teaser'),
    ).toBeHidden();

    await chooseSource(/^Imported/);
    await expect(authenticatedPage).toHaveURL(/source=imported/);
    await expect(
      authenticatedPage.getByText('Workflow demo clip'),
    ).toBeHidden();
    await expect(
      authenticatedPage.getByText('Creator collab teaser'),
    ).toBeHidden();
    await expect(
      authenticatedPage.getByRole('heading', { name: 'No matching signals' }),
    ).toBeVisible();

    await chooseSource(/^All/);
    await expect(
      authenticatedPage.getByText('Workflow demo clip'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Creator collab teaser'),
    ).toBeVisible();

    await assertNoErrorBoundaryFallback(authenticatedPage, `${BASE}/feed`);
    await captureEvidence(
      authenticatedPage,
      testInfo,
      'discovery-source-filter',
    );
  });

  test('For you mixes saved competitor ads with organic posts and filters Paid vs Organic without scanning', async ({
    authenticatedPage,
  }, testInfo) => {
    const startedScanUrls: string[] = [];
    await authenticatedPage.route(
      /\/ads\/research\/(?:watchlist\/[^/]+\/poll|search)/,
      async (route) => {
        startedScanUrls.push(route.request().url());
        await route.fulfill({ status: 500, body: 'unexpected scan' });
      },
    );
    await mockDiscoveryDeskFollowingFeed(authenticatedPage);
    await mockAdsResearchResults(authenticatedPage);

    await assertRouteRenders(authenticatedPage, `${BASE}/feed`);

    await expect(
      authenticatedPage.getByText('Workflow demo clip'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Meta Winter Sale Carousel'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Google Search Bundle Deal'),
    ).toBeVisible();

    await captureEvidence(authenticatedPage, testInfo, 'discovery-mixed-feed');

    await chooseFilterOption(authenticatedPage, 'Paid / Organic', /^Paid/);
    await expect(authenticatedPage).toHaveURL(/origin=paid/);
    await expect(
      authenticatedPage.getByText('Meta Winter Sale Carousel'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Workflow demo clip'),
    ).toBeHidden();

    await captureEvidence(authenticatedPage, testInfo, 'discovery-paid-filter');

    await chooseFilterOption(authenticatedPage, 'Paid / Organic', /^Organic/);
    await expect(authenticatedPage).toHaveURL(/origin=organic/);
    await expect(
      authenticatedPage.getByText('Workflow demo clip'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Meta Winter Sale Carousel'),
    ).toBeHidden();

    await chooseFilterOption(authenticatedPage, 'Paid / Organic', /^All/);
    await expect(
      authenticatedPage.getByText('Meta Winter Sale Carousel'),
    ).toBeVisible();

    await authenticatedPage.getByRole('button', { name: 'Refresh' }).click();
    await expect(
      authenticatedPage.getByText('Meta Winter Sale Carousel'),
    ).toBeVisible();
    expect(startedScanUrls).toEqual([]);
  });

  test('For you filters Proven ads, sorts by days running, and shows the read date (#12361)', async ({
    authenticatedPage,
  }, testInfo) => {
    await mockDiscoveryDeskFollowingFeed(authenticatedPage);
    await authenticatedPage.route(/\/ads\/research\/?(?:\?.*)?$/, (route) =>
      route.fulfill({
        body: JSON.stringify({
          connectedAds: [],
          filters: { source: 'public' },
          publicAds: [
            {
              accountName: 'Acme Running',
              channel: 'all',
              explanation: 'Multi-version ad.',
              id: 'ad-versions',
              longevity: { daysLive: 6, isStillRunning: true, score: 42 },
              metrics: {},
              observedAt: '2026-12-12T00:00:00.000Z',
              platform: 'google',
              source: 'public',
              sourceId: 'google-versions',
              sourceLabel: 'Google Ads Transparency',
              title: 'Three-Variant Search Ad',
              usagePolicy: 'remix_allowed',
              versionCount: 3,
            },
            {
              accountName: 'Acme Running',
              channel: 'all',
              explanation: 'Long-running winner.',
              id: 'ad-long',
              longevity: { daysLive: 21, isStillRunning: true, score: 70 },
              metrics: {},
              observedAt: '2026-12-10T00:00:00.000Z',
              platform: 'meta',
              source: 'public',
              sourceId: 'meta-long',
              sourceLabel: 'Meta Ad Library',
              title: 'Twenty-One Day Winner',
              usagePolicy: 'remix_allowed',
            },
            {
              accountName: 'Acme Running',
              channel: 'all',
              explanation: 'No dates or version count.',
              id: 'ad-undated',
              metrics: {},
              platform: 'tiktok',
              source: 'public',
              sourceId: 'tiktok-undated',
              sourceLabel: 'TikTok Ads Library',
              title: 'Undated Unproven Ad',
              usagePolicy: 'remix_allowed',
            },
          ],
          summary: {
            connectedCount: 0,
            publicCount: 3,
            reviewPolicy: 'Review required.',
            selectedPlatform: 'all',
            selectedSource: 'public',
          },
        }),
        contentType: 'application/json',
        status: 200,
      }),
    );

    await assertRouteRenders(authenticatedPage, `${BASE}/feed`);
    await expect(
      authenticatedPage.getByText('Twenty-One Day Winner'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Undated Unproven Ad'),
    ).toBeVisible();

    const longCard = authenticatedPage.getByTestId(
      'desk-light-card-ad:public:ad-long',
    );
    await expect(longCard.getByText(/21d live/)).toBeVisible();
    await expect(longCard.getByText(/Read/)).toBeVisible();

    await chooseFilterOption(authenticatedPage, 'Proven', /^Proven/);
    await expect(authenticatedPage).toHaveURL(/proven=proven/);
    await expect(
      authenticatedPage.getByText('Twenty-One Day Winner'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Three-Variant Search Ad'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Undated Unproven Ad'),
    ).toBeHidden();
    await expect(
      authenticatedPage.getByText('Workflow demo clip'),
    ).toBeHidden();

    await chooseFilterOption(authenticatedPage, 'Sort', 'Days running');
    await expect(authenticatedPage).toHaveURL(/sort=days_running/);
    const cards = authenticatedPage.locator(
      '[data-testid^="desk-light-card-"]',
    );
    await expect(cards.first()).toHaveAttribute(
      'data-testid',
      'desk-light-card-ad:public:ad-long',
    );

    await captureEvidence(
      authenticatedPage,
      testInfo,
      'discovery-proven-filter',
    );
  });

  test('streamer monitoring is opt-in from Discovery Sources', async ({
    authenticatedPage: page,
  }) => {
    await mockDiscoveryDeskFollowingFeed(page);
    await assertRouteRenders(page, `${BASE}/feed`);
    await page.getByRole('button', { name: 'Sources' }).click();
    await page.getByRole('menuitem', { name: 'Watch streamers' }).click();
    const dialog = page.getByRole('dialog', { name: 'Watch streamers' });
    await expect(dialog.getByText('xQc Clips', { exact: true })).toBeVisible();
    await expect(
      dialog.getByText('Asmongold TV', { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: 'Follow and sync channels' }),
    ).toBeEnabled();
    await expect(
      dialog.getByRole('link', { name: /download Blender brief/ }),
    ).toHaveCount(0);
  });

  test('For you lets people choose and watch competitors from the Sources menu without auto-scanning (#11560, #7372)', async ({
    authenticatedPage,
  }, testInfo) => {
    await mockDiscoveryDeskFollowingFeed(authenticatedPage);
    await mockAdsResearchResults(authenticatedPage);

    const watched: Array<{
      advertiserHandle: string;
      advertiserName: string;
      freshnessState: string;
      id: string;
      lastSnapshotRecordCount?: number;
      platform: string;
    }> = [
      {
        advertiserHandle: 'nike',
        advertiserName: 'Nike',
        freshnessState: 'fresh',
        id: 'watched-1',
        lastSnapshotRecordCount: 8,
        platform: 'meta',
      },
    ];
    const polledUrls: string[] = [];

    await authenticatedPage.route(
      /\/research\/scans\/?(?:\?.*)?$/,
      async (route) => {
        await route.fulfill({
          body: JSON.stringify({
            data: [
              {
                hasPlan: false,
                library: 'ads',
                limit: { maxScans: 1, windowMs: 604_800_000 },
                nextAvailableAt: null,
                remaining: 1,
                used: 0,
              },
              {
                hasPlan: true,
                library: 'trends',
                limit: { maxScans: 5, windowMs: 86_400_000 },
                nextAvailableAt: null,
                remaining: 5,
                used: 0,
              },
            ],
          }),
          contentType: 'application/json',
          status: 200,
        });
      },
    );

    await authenticatedPage.route(
      /\/ads\/research\/watchlist-readiness\/?(?:\?.*)?$/,
      async (route) => {
        await route.fulfill({
          body: JSON.stringify([
            {
              available: true,
              blockers: [],
              documentationUrl: 'https://www.facebook.com/ads/library/',
              platform: 'meta',
              provider: 'meta_ad_library',
              status: 'available',
            },
          ]),
          contentType: 'application/json',
          status: 200,
        });
      },
    );

    await authenticatedPage.route(
      /\/ad-watched-advertisers(?:\/[^/?]+)?(?:\?.*)?$/,
      async (route) => {
        const method = route.request().method();
        if (method === 'POST') {
          const payload = route.request().postDataJSON() as {
            advertiserHandle?: string;
            platform?: string;
          };
          const handle = (payload.advertiserHandle || 'competitor').replace(
            /^@/,
            '',
          );
          const created = {
            advertiserHandle: handle,
            advertiserName: handle,
            freshnessState: 'unavailable',
            id: `watched-${watched.length + 1}`,
            platform: payload.platform || 'meta',
          };
          watched.push(created);
          await route.fulfill({
            body: JSON.stringify({
              data: {
                attributes: created,
                id: created.id,
                type: 'ad-watched-advertisers',
              },
            }),
            contentType: 'application/json',
            status: 201,
          });
          return;
        }
        await route.fulfill({
          body: JSON.stringify({
            data: watched.map((entry) => ({
              attributes: entry,
              id: entry.id,
              type: 'ad-watched-advertisers',
            })),
          }),
          contentType: 'application/json',
          status: 200,
        });
      },
    );

    await authenticatedPage.route(
      /\/ads\/research\/watchlist\/[^/]+\/poll(?:\?.*)?$/,
      async (route) => {
        polledUrls.push(route.request().url());
        await route.fulfill({
          body: JSON.stringify({
            advertiserId: 'watched-1',
            recordCount: 2,
            status: 'success',
          }),
          contentType: 'application/json',
          status: 200,
        });
      },
    );

    await assertRouteRenders(authenticatedPage, `${BASE}/feed`);
    expect(polledUrls).toEqual([]);

    await authenticatedPage.getByRole('button', { name: 'Sources' }).click();
    const watchItem = authenticatedPage.getByRole('menuitem', {
      name: /Watch competitors/,
    });
    await expect(watchItem).toBeVisible();
    await captureEvidence(
      authenticatedPage,
      testInfo,
      'discovery-sources-menu',
    );

    await watchItem.click();
    const dialog = authenticatedPage.getByRole('dialog');
    await expect(dialog.getByText('Watched competitors')).toBeVisible();
    await expect(dialog.getByText('1 of 1 scan left this week')).toBeVisible();
    await expect(dialog.getByText('Nike')).toBeVisible();

    await dialog.getByLabel('Advertiser handle').fill('@allbirds');
    await dialog.getByRole('button', { name: 'Watch competitor' }).click();
    await expect(dialog.getByText('allbirds')).toBeVisible();
    expect(polledUrls).toEqual([]);

    await captureEvidence(
      authenticatedPage,
      testInfo,
      'discovery-sources-watchlist-modal',
    );

    await dialog.getByRole('button', { name: 'Poll nike now' }).click();
    await expect.poll(() => polledUrls.length).toBe(1);
  });

  test('Trends defaults to caption openings and outlier posts without a source', async ({
    authenticatedPage: page,
  }) => {
    await mockOutlierLibrary(page);
    await assertRouteRenders(page, `${BASE}/trends`);
    await expect(
      page.getByRole('heading', { name: /^Caption openings/ }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Outliers' })).toBeVisible();
    await chooseFilterOption(page, 'Source', /^Public trends/);
    await expect(page).toHaveURL(/source=trends/);
    await expect(
      page.getByText('Trending Topics', { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByText('Trending Topics', { exact: true }),
    ).toBeVisible();
    await chooseFilterOption(page, 'Source', /^Outliers/);
    await expect(page).not.toHaveURL(/source=/);
    await expect(
      page.getByRole('heading', { name: /^Caption openings/ }),
    ).toBeVisible();
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`Trends opens a linked niche with dated caption examples in ${theme}`, async ({
      authenticatedPage: page,
    }, testInfo) => {
      await page.setViewportSize({ width: 1680, height: 980 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.addInitScript(
        (selection) => localStorage.setItem('theme', selection),
        theme,
      );
      await page.route('**/v1/auth/bootstrap**', (route) => {
        const bootstrap = buildProtectedAppBootstrapPayload();
        return route.fulfill({
          json: {
            ...bootstrap,
            currentUser: {
              ...bootstrap.currentUser,
              settings: { ...bootstrap.currentUser.settings, theme },
            },
          },
        });
      });
      await mockOutlierLibrary(page);
      await assertRouteRenders(page, `${BASE}/trends?source=outliers&niche=ai`);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const openings = page.getByRole('table', { name: 'Caption openings' });
      await expect(
        openings.getByText('[Number] ways to [result]'),
      ).toBeVisible();
      await expect(openings.getByText('8.0x')).toBeVisible();
      await expect(
        openings.getByRole('link', { name: '@pixel' }),
      ).toHaveAttribute('href', 'https://example.test/pixel');
      await expect(openings.locator('time')).toHaveCount(2);
      const posts = page.getByRole('table', { name: 'Outlier posts' });
      await expect(posts.getByText('1.2M')).toBeVisible();
      await expect(posts.getByText('160.0k')).toBeVisible();
      await expect(posts.getByText('84.0k')).toBeVisible();
      await captureEvidence(page, testInfo, `trends-${theme}`);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.mouse.move(195, 500);
      // Scrolls down only, so text cut off sideways still fails.
      const scrollDownTo = (target: Locator) =>
        expect(async () => {
          await page.mouse.wheel(0, 150);
          await expect(target).toBeInViewport({ ratio: 1, timeout: 500 });
        }).toPass({ timeout: 20_000 });
      await expect(
        page.getByRole('heading', { name: /^Caption openings/ }),
      ).toBeVisible();
      await scrollDownTo(openings.getByText('8.0x'));
      await scrollDownTo(openings.getByRole('link', { name: '@kit' }));
      await scrollDownTo(posts.getByText('1.2M').filter({ visible: true }));
      await captureEvidence(page, testInfo, `trends-mobile-${theme}`);
      await openings.getByRole('link', { name: '@pixel' }).hover();
      await expect(
        page.getByRole('tooltip', { name: '3 AI tools for editing' }),
      ).toBeVisible();
      await chooseFilterOption(page, 'Source', /^Public trends/);
      await expect(page).toHaveURL(/source=trends/);
      await expect(openings).toHaveCount(0);
    });
  }

  test('Trends shows the formats of watched videos and what was seen apart from the guess', async ({
    authenticatedPage: page,
  }, testInfo) => {
    const { requestedUrls } = await mockOutlierLibrary(page);
    await page.setViewportSize({ width: 1680, height: 1400 });
    await assertRouteRenders(page, `${BASE}/trends?source=outliers&niche=ai`);

    const formats = page.getByRole('table', { name: 'Formats' });
    await expect(formats.getByRole('row', { name: /Demo/ })).toContainText(
      '11x',
    );
    const posts = page.getByRole('table', { name: 'Outlier posts' });
    await expect(posts.getByText('Not analysed')).toBeVisible();

    await posts.getByRole('row', { name: /@pixel/ }).click();
    await expect(
      page.getByRole('heading', { name: 'Seen in the video' }),
    ).toBeVisible();
    await expect(page.getByText('0:03–0:22')).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Why it may work' }),
    ).toBeVisible();
    await expect(
      page.getByText('This part is an AI guess, not a measured cause.'),
    ).toBeVisible();
    await captureEvidence(page, testInfo, 'trends-breakdown');

    await page.setViewportSize({ width: 390, height: 844 });
    const guess = page.getByText(/The result comes before the explanation/);
    await guess.scrollIntoViewIfNeeded();
    await expect(guess).toBeInViewport({ ratio: 1 });
    await captureEvidence(page, testInfo, 'trends-breakdown-mobile');

    await page.setViewportSize({ width: 1680, height: 1400 });
    const format = await openFilterFacet(page, 'Format');
    await format.getByRole('menuitemcheckbox', { name: /^Demo/ }).click();
    await expect(page).toHaveURL(/videoFormat=demo/);
    await expect
      .poll(() => requestedUrls.some((url) => url.includes('videoFormat=demo')))
      .toBe(true);
  });

  test('Source Outliers lists videos that beat their creator and plays one on its platform', async ({
    authenticatedPage,
  }) => {
    await mockDiscoveryDeskFollowingFeed(authenticatedPage);
    const { requestedUrls } = await mockOutlierLibrary(authenticatedPage);

    await assertRouteRenders(authenticatedPage, `${BASE}/feed`);
    await chooseFilterOption(authenticatedPage, 'Source', /^Outliers/);
    await expect(authenticatedPage).toHaveURL(/source=outliers/);

    const row = authenticatedPage.getByRole('row', {
      name: /One-take demo of the thing we shipped last night/,
    });
    await expect(row).toBeVisible();
    await expect(row.getByText('6.3x')).toBeVisible();
    await expect(row.locator('time')).toHaveCount(2);
    // The creator's niche has its own column.
    await expect(row.getByText('Business')).toBeVisible();

    // Refresh replaces the desk's own when the outlier library is open, and
    // reloads the list.
    const readsBeforeRefresh = requestedUrls.length;
    await authenticatedPage.getByRole('button', { name: 'Refresh' }).click();
    await expect
      .poll(() => requestedUrls.length)
      .toBeGreaterThan(readsBeforeRefresh);

    // The niche, type, account size and posted-by facets sit in the one Filters menu and
    // are sent to the list as comma lists.
    const niche = await openFilterFacet(authenticatedPage, 'Niche');
    await niche.getByRole('menuitemcheckbox', { name: /^Pets/ }).click();
    await expect(authenticatedPage).toHaveURL(/niche=pets/);
    await expect
      .poll(() => requestedUrls.some((url) => url.includes('niche=pets')))
      .toBe(true);
    await expect(
      authenticatedPage.getByText(/Not enough data. No opening type/),
    ).toBeVisible();
    await authenticatedPage.keyboard.press('Escape');

    const postedBy = await openFilterFacet(authenticatedPage, 'Posted by');
    await postedBy.getByRole('menuitemcheckbox', { name: /^Brand/ }).click();
    await expect(authenticatedPage).toHaveURL(/postedBy=brand/);
    await expect
      .poll(() => requestedUrls.some((url) => url.includes('postedBy=brand')))
      .toBe(true);
    await authenticatedPage.keyboard.press('Escape');

    await row.click();
    await authenticatedPage
      .getByRole('button', {
        name: /^Play One-take demo of the thing we shipped last night/,
      })
      .click();
    await expect(
      authenticatedPage.locator(
        'iframe[src="https://www.tiktok.com/player/v1/7300000000000000000?rel=0"]',
      ),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('button', { name: 'Remix for my brand' }),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('link', { name: 'Open original' }),
    ).toHaveAttribute(
      'href',
      'https://www.tiktok.com/@buildlog/video/7300000000000000000',
    );

    await authenticatedPage
      .getByRole('row', { name: /Clip with a link that is not a web page/ })
      .click();
    await expect(
      authenticatedPage.getByRole('button', { name: 'Remix for my brand' }),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('link', { name: 'Open original' }),
    ).toHaveCount(0);

    // An X post has no embedded player, so its text and creator show instead.
    await authenticatedPage
      .getByRole('row', { name: /We deleted half the product/ })
      .click();
    await expect(authenticatedPage.getByRole('figure')).toContainText(
      '@founderlog',
    );
    await expect(
      authenticatedPage.getByRole('link', { name: 'Open original' }),
    ).toHaveAttribute(
      'href',
      'https://x.com/founderlog/status/1990000000000000000',
    );

    await assertNoErrorBoundaryFallback(authenticatedPage, `${BASE}/feed`);
  });

  test('accessibility: the Desk Source filter is keyboard operable', async ({
    authenticatedPage,
  }) => {
    await mockDiscoveryDeskFollowingFeed(authenticatedPage);

    await assertRouteRenders(authenticatedPage, `${BASE}/feed`);

    const filters = authenticatedPage.getByRole('button', { name: /^Filters/ });
    await filters.focus();
    await filters.press('Enter');
    const source = authenticatedPage.getByRole('menuitem', { name: /^Source/ });
    await source.focus();
    await source.press('ArrowRight');
    await authenticatedPage
      .getByRole('menuitemradio', { name: /^Public trends/ })
      .press('Enter');
    await expect(authenticatedPage).toHaveURL(/source=trends/);
  });

  test('Ads page renders, refresh re-fetches, and the platform filter switches with observable state', async ({
    authenticatedPage,
  }, testInfo) => {
    await mockAdsResearchResults(authenticatedPage);
    await authenticatedPage.clock.install();

    await assertRouteRenders(authenticatedPage, `${BASE}/ads`);

    // Both seeded ads (one Meta, one Google) render on the default "all"
    // platform filter.
    await expect(
      authenticatedPage.getByTestId('ads-tile-public-ads-research-meta-1'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByTestId('ads-tile-public-ads-research-google-1'),
    ).toBeVisible();

    const search = authenticatedPage.getByPlaceholder('Search ads');
    await expect(search).toBeVisible();
    await search.fill('winter');

    // Search is client-side over the fetched ads (title/headline/body/
    // accountName) — it must narrow to the matching ad only.
    await expect(
      authenticatedPage.getByTestId('ads-tile-public-ads-research-meta-1'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByTestId('ads-tile-public-ads-research-google-1'),
    ).toBeHidden();
    await search.fill('');
    await search.press('Escape');

    const refreshButton = authenticatedPage.getByRole('button', {
      name: 'Refresh',
    });
    await expect(refreshButton).toBeVisible();
    const refetched = authenticatedPage.waitForResponse(
      (response) =>
        response.url().includes('/ads/research') &&
        response.request().method() === 'GET',
    );
    await refreshButton.click();
    await refetched;

    // The platform strip lives in the one nested Filters menu.
    await expect(authenticatedPage.getByRole('tab')).toHaveCount(0);
    const choosePlatform = async (name: RegExp) => {
      await chooseFilterOption(authenticatedPage, 'Platform', name);
    };

    await choosePlatform(/^Google \+ YouTube/);
    await expect(authenticatedPage).toHaveURL(/platform=google/);
    // The platform filter is server-side (`filters.platform` on
    // `service.list()`) — the mock must honor it, so only the Google ad
    // should remain.
    await expect(
      authenticatedPage.getByTestId('ads-tile-public-ads-research-google-1'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByTestId('ads-tile-public-ads-research-meta-1'),
    ).toBeHidden();

    await choosePlatform(/^Meta/);
    await expect(authenticatedPage).toHaveURL(/platform=meta/);
    await expect(
      authenticatedPage.getByTestId('ads-tile-public-ads-research-meta-1'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByTestId('ads-tile-public-ads-research-google-1'),
    ).toBeHidden();

    await assertNoErrorBoundaryFallback(authenticatedPage, `${BASE}/ads`);
    await captureEvidence(authenticatedPage, testInfo, 'discovery-ads');
  });

  test('Ads search shows saved competitor ads on the same wall, filtered from the one Filters menu', async ({
    authenticatedPage,
  }) => {
    await mockAdsResearchResults(authenticatedPage);
    const discovery = await mockAdsDiscovery(authenticatedPage);

    await assertRouteRenders(authenticatedPage, `${BASE}/ads`);

    // One search field; nothing is searched before a keyword is typed.
    await expect(authenticatedPage.getByTestId('ads-wall')).toBeVisible();
    expect(discovery.requests).toHaveLength(0);

    await authenticatedPage.getByPlaceholder('Search ads').fill('coffee');

    const competitorTile = authenticatedPage.getByTestId(
      'ads-discovery-tile-discovery-sample-1',
    );
    await expect(competitorTile).toBeVisible();
    await expect(
      authenticatedPage.getByTestId('ads-wall').getByText('Brew Lab Coffee'),
    ).toBeVisible();
    expect(discovery.requests.at(-1)?.get('keyword')).toBe('coffee');
    expect(discovery.requests.at(-1)?.get('platform')).toBe('meta');

    // Format and country live in the Filters menu, next to the platform.
    await chooseFilterOption(authenticatedPage, 'Format', /^Videos only/);
    await expect
      .poll(() => discovery.requests.at(-1)?.get('mediaType'))
      .toBe('video');

    await assertNoErrorBoundaryFallback(authenticatedPage, `${BASE}/ads`);
  });

  test('bare Discovery path redirects to the Feed', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(authenticatedPage, BASE);

    await expect(authenticatedPage).not.toHaveURL(/login|sign-in/);
    await expect(authenticatedPage).toHaveURL(/discovery\/feed/);
  });

  test('browser back navigation between Discovery pages works', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(authenticatedPage, `${BASE}/feed`);

    await assertRouteRenders(authenticatedPage, `${BASE}/ads`);
    await expect(authenticatedPage).toHaveURL(/discovery\/ads/);

    await authenticatedPage.goBack();
    await expect(authenticatedPage).toHaveURL(/discovery\/feed/);
    await assertNoErrorBoundaryFallback(authenticatedPage, `${BASE}/feed`);
  });
});
