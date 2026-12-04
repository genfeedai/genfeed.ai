import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page } from '@playwright/test';
import {
  mockActiveSubscription,
  mockAdsResearchNicheChoices,
  mockAdsResearchResults,
  mockAnalyticsData,
  mockDiscoveryDeskFollowingFeed,
  mockResearchScans,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { DiscoveryPage } from '../../pages/discovery.page';
import { chooseFilterOption } from '../../utils/filter-menu';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';

/** Picks one platform in the Platform facet of the shared Filters menu. */
async function chooseAdsPlatform(page: Page, name: RegExp): Promise<void> {
  await chooseFilterOption(page, 'Platform', name);
}

/**
 * E2E tests for the Discovery section.
 *
 * Tests verify /discovery (redirects to /discovery/feed),
 * /discovery/feed (the Signal Desk), and /discovery/ads, including its
 * per-platform tab filter. All API calls are mocked - no real backend
 * requests occur.
 *
 * /discovery/socials, /discovery/following, /discovery/discovery,
 * /discovery/[platform], and /discovery/ads/{google,meta,tiktok,x} were
 * retired with no redirects by #4317 (closes #4299) — the Following filter,
 * per-platform pages, and Socials sub-page were folded into the Desk and the
 * Ads platform tabs. Their coverage lives in the tests below against the
 * current routes; do not re-add tests against the retired paths.
 */
test.describe('Discovery section', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockAnalyticsData(authenticatedPage);
  });

  test.describe('Feed Page', () => {
    test('should redirect /discovery to /discovery/feed', async ({
      authenticatedPage,
    }) => {
      const discoveryPage = new DiscoveryPage(authenticatedPage);

      await discoveryPage.goto(APP_ROUTES.DISCOVERY.ROOT);
      await expect(authenticatedPage).not.toHaveURL(/login|sign-in/);

      await expect(authenticatedPage).toHaveURL(/discovery\/feed/);
      await assertNoErrorBoundaryFallback(
        authenticatedPage,
        APP_ROUTES.DISCOVERY.FEED,
      );
    });

    test('should display /discovery/feed with main content', async ({
      authenticatedPage,
    }) => {
      const discoveryPage = new DiscoveryPage(authenticatedPage);

      await discoveryPage.gotoSection('feed');
      await expect(authenticatedPage).not.toHaveURL(/login|sign-in/);

      await expect(authenticatedPage).toHaveURL(/discovery\/feed/);
      await assertNoErrorBoundaryFallback(
        authenticatedPage,
        APP_ROUTES.DISCOVERY.FEED,
      );
      await expect(discoveryPage.mainContent).toBeVisible();
    });

    test('shows how many niche scans are left and starts one', async ({
      authenticatedPage,
    }) => {
      await mockResearchScans(authenticatedPage, { remaining: 5 });
      const discoveryPage = new DiscoveryPage(authenticatedPage);

      await discoveryPage.gotoSection('feed');

      await expect(
        authenticatedPage.getByTestId('research-scan-badge'),
      ).toHaveText(/5 of 5 scans left today/i);
      await expect(
        authenticatedPage.getByRole('button', { name: 'Scan niche' }),
      ).toBeEnabled();
    });

    test('says when the next scan opens once the trends scans are used', async ({
      authenticatedPage,
    }) => {
      await mockResearchScans(authenticatedPage, {
        hasPlan: false,
        nextAvailableAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        remaining: 0,
      });
      const discoveryPage = new DiscoveryPage(authenticatedPage);

      await discoveryPage.gotoSection('feed');

      await expect(
        authenticatedPage.getByTestId('research-scan-limit'),
      ).toContainText("You have used this week's scan");
      await expect(
        authenticatedPage.getByRole('link', { name: 'See plans' }),
      ).toBeVisible();
      await expect(
        authenticatedPage.getByRole('button', { name: 'Scan niche' }),
      ).toBeDisabled();
    });

    test('should have proper page title for feed', async ({
      authenticatedPage,
    }) => {
      const discoveryPage = new DiscoveryPage(authenticatedPage);

      await discoveryPage.gotoSection('feed');
      await expect(authenticatedPage).not.toHaveURL(/login|sign-in/);
      await assertNoErrorBoundaryFallback(
        authenticatedPage,
        APP_ROUTES.DISCOVERY.FEED,
      );

      await expect(authenticatedPage).toHaveTitle(/Discovery|Genfeed/i);
    });

    test('should display sidebar on feed page', async ({
      authenticatedPage,
    }) => {
      const discoveryPage = new DiscoveryPage(authenticatedPage);

      await discoveryPage.gotoSection('feed');
      await expect(authenticatedPage).not.toHaveURL(/login|sign-in/);
      await assertNoErrorBoundaryFallback(
        authenticatedPage,
        APP_ROUTES.DISCOVERY.FEED,
      );

      await expect(discoveryPage.sidebar).toBeVisible();
    });
  });

  test.describe('Discovery ads pages', () => {
    test('should display /discovery/ads with main content', async ({
      authenticatedPage,
    }) => {
      const discoveryPage = new DiscoveryPage(authenticatedPage);

      await discoveryPage.gotoSection('ads');
      await expect(authenticatedPage).not.toHaveURL(/login|sign-in/);
      await assertNoErrorBoundaryFallback(
        authenticatedPage,
        APP_ROUTES.DISCOVERY.ADS,
      );

      await expect(authenticatedPage).toHaveURL(/discovery\/ads/);
      await expect(discoveryPage.mainContent).toBeVisible();
      await expect(
        authenticatedPage.getByRole('button', { name: /^Filters/ }),
      ).toBeVisible();
      // The page has one search field and the Filters menu; the separate
      // saved-ads form and its niche input are gone.
      await expect(
        authenticatedPage.getByPlaceholder('Search ads'),
      ).toBeVisible();
      await expect(authenticatedPage.getByPlaceholder(/niche/i)).toHaveCount(0);
    });

    test('should have proper page title for ads', async ({
      authenticatedPage,
    }) => {
      const discoveryPage = new DiscoveryPage(authenticatedPage);

      await discoveryPage.gotoSection('ads');
      await expect(authenticatedPage).not.toHaveURL(/login|sign-in/);
      await assertNoErrorBoundaryFallback(
        authenticatedPage,
        APP_ROUTES.DISCOVERY.ADS,
      );

      await expect(authenticatedPage).toHaveTitle(
        /Ads|Intelligence|Research|Genfeed/i,
      );
    });

    // #4317 collapsed the /discovery/ads/{google,meta,tiktok,x} sub-pages
    // into a platform query filter (?platform=) on this one page, now a facet
    // of the Filters menu — the per-platform capability was redesigned, not
    // removed, so it is covered here against the current menu instead of the
    // retired routes.
    test('should switch to the Google + YouTube platform', async ({
      authenticatedPage,
    }) => {
      await mockAdsResearchResults(authenticatedPage);
      const discoveryPage = new DiscoveryPage(authenticatedPage);

      await discoveryPage.gotoSection('ads');
      await expect(authenticatedPage).not.toHaveURL(/login|sign-in/);
      await assertNoErrorBoundaryFallback(
        authenticatedPage,
        APP_ROUTES.DISCOVERY.ADS,
      );

      await chooseAdsPlatform(authenticatedPage, /^Google \+ YouTube/);

      await expect(authenticatedPage).toHaveURL(/platform=google/);
      await expect(discoveryPage.mainContent).toBeVisible();
      // The platform filter is server-side — only the Google ad renders.
      await expect(
        authenticatedPage.getByTestId('ads-tile-public-ads-research-google-1'),
      ).toBeVisible();
      await expect(
        authenticatedPage.getByTestId('ads-tile-public-ads-research-meta-1'),
      ).toBeHidden();
    });

    // #11787: the niche choices come from the corpus, not from the ads on
    // screen, so an empty result set still offers every niche.
    test('should pick and switch niches while no ad is loaded', async ({
      authenticatedPage,
    }) => {
      const { requestedIndustries } = await mockAdsResearchNicheChoices(
        authenticatedPage,
        ['Fitness', 'Legal', 'SaaS'],
      );
      const discoveryPage = new DiscoveryPage(authenticatedPage);

      await discoveryPage.gotoSection('ads');
      await assertNoErrorBoundaryFallback(
        authenticatedPage,
        APP_ROUTES.DISCOVERY.ADS,
      );

      await chooseFilterOption(authenticatedPage, 'Niche', /^Legal$/);
      await expect(authenticatedPage).toHaveURL(/industry=Legal/);
      await expect.poll(() => requestedIndustries).toContain('Legal');

      // The pick narrowed the list to nothing, yet another niche is one
      // choice away without clearing the filter first.
      await chooseFilterOption(authenticatedPage, 'Niche', /^Fitness$/);
      await expect(authenticatedPage).toHaveURL(/industry=Fitness/);
      await expect.poll(() => requestedIndustries).toContain('Fitness');
    });

    test('should switch to the Meta ads platform', async ({
      authenticatedPage,
    }) => {
      await mockAdsResearchResults(authenticatedPage);
      const discoveryPage = new DiscoveryPage(authenticatedPage);

      await discoveryPage.gotoSection('ads');
      await expect(authenticatedPage).not.toHaveURL(/login|sign-in/);
      await assertNoErrorBoundaryFallback(
        authenticatedPage,
        APP_ROUTES.DISCOVERY.ADS,
      );

      await chooseAdsPlatform(authenticatedPage, /^Meta/);

      await expect(authenticatedPage).toHaveURL(/platform=meta/);
      await expect(discoveryPage.mainContent).toBeVisible();
      await expect(
        authenticatedPage.getByTestId('ads-tile-public-ads-research-meta-1'),
      ).toBeVisible();
      await expect(
        authenticatedPage.getByTestId('ads-tile-public-ads-research-google-1'),
      ).toBeHidden();
    });
  });

  test.describe('Navigation', () => {
    test('should maintain state after page refresh on discovery feed', async ({
      authenticatedPage,
    }) => {
      const discoveryPage = new DiscoveryPage(authenticatedPage);

      // Seed one 'trends' row ("Workflow demo clip", the default
      // /trends/content mock) and one 'following' row ("Creator collab
      // teaser") so the source filter has an observable effect on the
      // rendered rows, not just the URL — a reload that ignored the filter
      // would still keep `source=trends` in the URL but would show both.
      await mockDiscoveryDeskFollowingFeed(authenticatedPage);

      await discoveryPage.gotoSection('feed');
      await expect(authenticatedPage).not.toHaveURL(/login|sign-in/);
      await assertNoErrorBoundaryFallback(
        authenticatedPage,
        APP_ROUTES.DISCOVERY.FEED,
      );

      // The Desk's source filter is URL-backed (`?source=`) — select a
      // non-default source in the Filters menu so refresh has real state to
      // preserve.
      await chooseFilterOption(authenticatedPage, 'Source', /^Public trends/);
      await expect(authenticatedPage).toHaveURL(/source=trends/);
      await expect(
        authenticatedPage.getByText('Workflow demo clip'),
      ).toBeVisible();
      await expect(
        authenticatedPage.getByText('Creator collab teaser'),
      ).toBeHidden();

      await authenticatedPage.reload();
      await discoveryPage.waitForPageLoad();
      await assertNoErrorBoundaryFallback(
        authenticatedPage,
        APP_ROUTES.DISCOVERY.FEED,
      );

      await expect(authenticatedPage).toHaveURL(/discovery\/feed/);
      await expect(authenticatedPage).toHaveURL(/source=trends/);
      await expect(discoveryPage.mainContent).toBeVisible();

      // The active source and the row filtering it drives must both survive
      // the reload — not only the URL param.
      await expect(
        authenticatedPage.getByRole('button', { name: /^Filters/ }),
      ).toContainText('1');
      await expect(
        authenticatedPage.getByText('Workflow demo clip'),
      ).toBeVisible();
      await expect(
        authenticatedPage.getByText('Creator collab teaser'),
      ).toBeHidden();
    });

    test('should handle browser back from ads to discovery feed', async ({
      authenticatedPage,
    }) => {
      const discoveryPage = new DiscoveryPage(authenticatedPage);

      await discoveryPage.gotoSection('feed');
      await expect(authenticatedPage).not.toHaveURL(/login|sign-in/);

      await discoveryPage.gotoSection('ads');
      await expect(authenticatedPage).toHaveURL(/discovery\/ads/);

      await authenticatedPage.goBack();
      await expect(authenticatedPage).toHaveURL(/discovery\/feed/);
      await assertNoErrorBoundaryFallback(
        authenticatedPage,
        APP_ROUTES.DISCOVERY.FEED,
      );
    });
  });
});

test.describe('Discovery — unauthenticated access', () => {
  test('should redirect unauthenticated user from /discovery to login', async ({
    unauthenticatedPage,
  }) => {
    await unauthenticatedPage.goto(APP_ROUTES.DISCOVERY.ROOT);
    await unauthenticatedPage.waitForLoadState('domcontentloaded');

    await expect(unauthenticatedPage).toHaveURL(/login|sign-in/, {
      timeout: 10000,
    });
    await assertNoErrorBoundaryFallback(unauthenticatedPage, '/login');
  });

  test('should redirect unauthenticated user from /discovery/feed to login', async ({
    unauthenticatedPage,
  }) => {
    await unauthenticatedPage.goto(APP_ROUTES.DISCOVERY.FEED);
    await unauthenticatedPage.waitForLoadState('domcontentloaded');

    await expect(unauthenticatedPage).toHaveURL(/login|sign-in/, {
      timeout: 10000,
    });
    await assertNoErrorBoundaryFallback(unauthenticatedPage, '/login');
  });

  test('should redirect unauthenticated user from /discovery/ads to login', async ({
    unauthenticatedPage,
  }) => {
    await unauthenticatedPage.goto(APP_ROUTES.DISCOVERY.ADS);
    await unauthenticatedPage.waitForLoadState('domcontentloaded');

    await expect(unauthenticatedPage).toHaveURL(/login|sign-in/, {
      timeout: 10000,
    });
    await assertNoErrorBoundaryFallback(unauthenticatedPage, '/login');
  });
});
