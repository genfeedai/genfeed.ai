import {
  mockActiveSubscription,
  mockLibraryData,
} from '@e2e/fixtures/api-mocks.fixture';
import { expect, test } from '@e2e/fixtures/auth.fixture';
import { openMainMenu } from '@e2e/utils/app-chrome';
import {
  delayServerRenders,
  isPrefetchRequest,
  PREFETCH_QUIET_MS,
  PREFETCH_TIMEOUT_MS,
  readClickToCommitMs,
  recordNavigationTiming,
  SERVER_LATENCY_MS,
  trackPrefetches,
} from '@e2e/utils/instant-navigation';
import { expectCommitWithinBudget } from '@e2e/utils/navigation-budget';
import { waitRealTime } from '@e2e/utils/real-time';
import {
  APP_ROUTES,
  createBrandAppRoute,
} from '@genfeedai/contracts/constants';
import type { Page } from '@playwright/test';

const INSTANT_BUDGET_MS = 400;
const SLOW_RENDER_MS = 3_000;
const PROGRESS_BUDGET_MS = 1_000;

// A click on a rail destination must paint the destination without waiting for
// a server render: the link is prefetched on viewport entry and the visited
// route stays cached (#6227). The server render is delayed to make a missed
// prefetch visible as click-to-commit time.
test('rail navigation paints without waiting for a server render', async ({
  authenticatedPage: page,
}, testInfo) => {
  const placeholderRequests: string[] = [];
  const isPrefetched = trackPrefetches(page);
  page.on('request', (request) => {
    if (/%%drp:|%25%25drp/i.test(request.url())) {
      placeholderRequests.push(request.url());
    }
  });
  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  await mockLibraryData(page);

  await expectCommitWithinBudget({
    budgetMs: INSTANT_BUDGET_MS,
    label: (elapsedMs) =>
      `${elapsedMs}ms (server render delayed ${SERVER_LATENCY_MS}ms)`,
    measure: async () => {
      await page.goto(
        createBrandAppRoute('test-org', 'brand-1', APP_ROUTES.LIBRARY.ASSETS),
      );
      await expect(
        page.getByRole('heading', { name: 'All assets', exact: true }),
      ).toBeVisible();

      await openMainMenu(page);
      const target = page.getByTestId('app-sidebar-page-analytics');
      await expect(target).toBeVisible();
      const href = await target.getAttribute('href');
      expect(href).not.toContain('%%drp:');

      await expect
        .poll(() => isPrefetched(href ?? ''), {
          message: 'sidebar destination is prefetched on viewport entry',
          timeout: PREFETCH_TIMEOUT_MS,
        })
        .toBe(true);
      await delayServerRenders(page);
      await recordNavigationTiming(page);

      await target.click();
      await page.waitForURL((url) => url.pathname === href);
      await expect(page.locator('main').first()).toBeVisible();
      await expect(page.getByTestId('app-sidebar')).toBeVisible();
      return readClickToCommitMs(page);
    },
    testInfo,
  });
  expect(placeholderRequests).toEqual([]);
});

// Every daily app, clicked from a page outside the sidebar (brand settings,
// where no item is active). The destination's own page must be in the route
// shell: a page that reads request data at its top level prerenders as an
// empty hole, and the click waits for the server render with the progress bar
// running even though the route was prefetched (Library did, while its page
// read the query string).
for (const testId of [
  'agent-threads-panel-assistant',
  'app-sidebar-page-library',
  'app-sidebar-page-publishing',
  'app-sidebar-page-analytics',
] as const) {
  test(`${testId} paints from the activity page without waiting for a server render`, async ({
    authenticatedPage: page,
  }, testInfo) => {
    const isPrefetched = trackPrefetches(page);
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await mockLibraryData(page);

    await expectCommitWithinBudget({
      budgetMs: INSTANT_BUDGET_MS,
      label: (elapsedMs) =>
        `${elapsedMs}ms (server render delayed ${SERVER_LATENCY_MS}ms)`,
      measure: async () => {
        await page.goto(
          createBrandAppRoute(
            'test-org',
            'brand-1',
            APP_ROUTES.WORKSPACE.ACTIVITY,
          ),
        );

        await openMainMenu(page);
        // The id is on the link itself, or on the row around it (assistant).
        const target = page
          .getByTestId(testId)
          .locator('xpath=descendant-or-self::a');
        await expect(target).toBeVisible();
        const href = await target.getAttribute('href');
        await expect
          .poll(() => isPrefetched(href ?? ''), {
            message: 'sidebar destination is prefetched before the click',
            timeout: PREFETCH_TIMEOUT_MS,
          })
          .toBe(true);
        await delayServerRenders(page);
        await recordNavigationTiming(page);

        await target.click();
        await page.waitForURL((url) => url.pathname === href);
        return readClickToCommitMs(page);
      },
      testInfo,
    });
  });
}

// Destinations behind the sidebar's More menu have no link on screen to prefetch
// them, so the shell keeps every destination prefetched itself. Opening
// the menu and clicking straight away must paint like a sidebar click.
test('a More menu destination paints without waiting for a server render', async ({
  authenticatedPage: page,
}, testInfo) => {
  const isPrefetched = trackPrefetches(page);
  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  await mockLibraryData(page);
  const href = createBrandAppRoute(
    'test-org',
    'brand-1',
    APP_ROUTES.STUDIO.STORYBOARD,
  );

  await expectCommitWithinBudget({
    budgetMs: INSTANT_BUDGET_MS,
    label: (elapsedMs) =>
      `${elapsedMs}ms (server render delayed ${SERVER_LATENCY_MS}ms)`,
    measure: async () => {
      await page.goto(
        createBrandAppRoute('test-org', 'brand-1', APP_ROUTES.LIBRARY.ASSETS),
      );
      await expect(
        page.getByRole('heading', { name: 'All assets', exact: true }),
      ).toBeVisible();

      await openMainMenu(page);
      await expect
        .poll(() => isPrefetched(href), {
          message: 'More menu destination is prefetched before the menu opens',
          timeout: PREFETCH_TIMEOUT_MS,
        })
        .toBe(true);
      await delayServerRenders(page);

      await page.getByTestId('app-sidebar-more').click();
      const target = page.getByTestId('app-sidebar-more-item-storyboard');
      await expect(target).toHaveAttribute('href', href);
      await recordNavigationTiming(page);

      await target.click();
      await page.waitForURL((url) => url.pathname === href);
      await expect(page.locator('main').first()).toBeVisible();
      return readClickToCommitMs(page);
    },
    testInfo,
  });
});

// Cached routes stay mounted while hidden, so shell overlays opened on one
// route must not survive navigating away and back.
test('an open shell popover closes on route change and stays closed on return', async ({
  authenticatedPage: page,
}) => {
  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  await mockLibraryData(page);
  const origin = createBrandAppRoute(
    'test-org',
    'brand-1',
    APP_ROUTES.LIBRARY.ASSETS,
  );
  await page.goto(origin);

  await openMainMenu(page);
  const trigger = page.getByTestId('scope-switcher-trigger').first();
  await expect(trigger).toBeVisible();
  await trigger.click();
  const menu = page.getByRole('listbox');
  await expect(menu.first()).toBeVisible();

  // With its brands closed, the open menu does not cover the Assistant link.
  const organization = 'Test Organization';
  const brands = page.getByRole('group', { name: organization });
  await expect(brands).toBeVisible();
  await page.getByRole('option', { name: organization }).click();
  await expect(brands).toBeHidden();
  await expect(menu.first()).toBeVisible();
  const assistant = page
    .getByTestId('agent-threads-panel-assistant')
    .getByRole('link');
  const href = await assistant.getAttribute('href');
  await assistant.click();
  await page.waitForURL((url) => url.pathname === href);
  await expect(page.getByRole('listbox')).toHaveCount(0);

  await page.goBack();
  await page.waitForURL((url) => url.pathname === origin);
  await expect(
    page.getByRole('heading', { name: 'All assets', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

// A click on a route whose prefetch has not landed (cold, or stale after the
// 300s stale time) waits for the server render with the old page unchanged.
// The click must be acknowledged at once, or it looks ignored and people
// click again. Every RSC response is delayed so the destination cannot be
// prefetched before the click.
test('a slow navigation shows progress until the destination commits', async ({
  authenticatedPage: page,
}) => {
  await page.route(
    (url) => url.searchParams.has('_rsc'),
    async (route) => {
      await waitRealTime(SLOW_RENDER_MS);
      await route.fallback();
    },
  );
  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  await mockLibraryData(page);
  const origin = createBrandAppRoute(
    'test-org',
    'brand-1',
    APP_ROUTES.LIBRARY.ASSETS,
  );
  await page.goto(origin);
  await expect(
    page.getByRole('heading', { name: 'All assets', exact: true }),
  ).toBeVisible();

  await openMainMenu(page);
  const target = page.getByTestId('app-sidebar-page-analytics');
  const href = await target.getAttribute('href');
  await target.click();

  const progress = page.getByRole('progressbar', { name: 'Loading page' });
  await expect(progress).toBeVisible({ timeout: PROGRESS_BUDGET_MS });
  expect(new URL(page.url()).pathname).toBe(origin);

  await page.waitForURL((url) => url.pathname === href);
  await expect(progress).toBeHidden();
});

const REFRESH_SETTLE_MS = 3_000;
const KEPT_WARM_BUDGET_MS = 150;
const STALE_AFTER_MS = 6 * 60_000;
const EARLY_CLICK_DELAY_MS = 1_000;
const FIRST_SECOND_MS = 1_000;

function prefetchedPathnames(page: Page): string[] {
  const pathnames: string[] = [];
  page.on('request', (request) => {
    if (isPrefetchRequest(request)) {
      pathnames.push(new URL(request.url()).pathname);
    }
  });
  return pathnames;
}

// The router's RSC prefetches with the time the browser started each one,
// measured in the page. The test's own clock cannot time them: the driver
// delivers request events to the test late and in bursts on a loaded runner.
async function timedPrefetches(
  page: Page,
): Promise<{ now: number; requests: { pathname: string; start: number }[] }> {
  return page.evaluate(() => ({
    now: performance.now(),
    requests: performance
      .getEntriesByType('resource')
      .filter((entry) => entry.name.includes('_rsc='))
      .map((entry) => ({
        pathname: new URL(entry.name).pathname,
        start: entry.startTime,
      })),
  }));
}

// The first sidebar destination that is not the page the person is on.
async function pickSidebarDestination(page: Page) {
  const sidebar = page.getByTestId('sidebar-shell').first();
  await expect(sidebar).toBeVisible();
  const currentPath = new URL(page.url()).pathname;
  let href: string | undefined;
  // The shell paints before its links do.
  await expect
    .poll(
      async () => {
        const hrefs = await sidebar
          .locator('a[href^="/test-org/"]')
          .evaluateAll((links) =>
            links.map((link) => link.getAttribute('href') ?? ''),
          );
        href = hrefs.find(
          (candidate) => candidate && candidate.split('?')[0] !== currentPath,
        );
        return href;
      },
      { message: 'a sidebar destination other than the current page' },
    )
    .toBeTruthy();
  return {
    href: href as string,
    link: sidebar.locator(`a[href="${href}"]`).first(),
  };
}

// Prepared pages expire after 300s. Only the rail used to be refreshed, so a
// sidebar click after minutes on one page waited for the server render with
// the progress bar running.
test('a sidebar click after minutes on one page paints without waiting for a server render', async ({
  authenticatedPage: page,
}, testInfo) => {
  await page.clock.install();
  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  await mockLibraryData(page);
  const requested = prefetchedPathnames(page);
  let destination = '';

  await expectCommitWithinBudget({
    budgetMs: KEPT_WARM_BUDGET_MS,
    label: (elapsedMs) =>
      `${elapsedMs}ms after ${STALE_AFTER_MS / 1000}s on one page (${destination})`,
    measure: async () => {
      requested.length = 0;
      await page.goto(
        createBrandAppRoute('test-org', 'brand-1', APP_ROUTES.LIBRARY.ASSETS),
      );
      await expect(
        page.getByRole('heading', { name: 'All assets', exact: true }),
      ).toBeVisible();

      const { href, link } = await pickSidebarDestination(page);
      destination = href;
      const pathname = href.split('?')[0];
      await expect
        .poll(() => requested.includes(pathname), {
          message: 'sidebar destination is prepared after the shell paints',
          timeout: PREFETCH_TIMEOUT_MS,
        })
        .toBe(true);

      // The jump must land after the page's own prefetches have drained, or
      // requests still queued would refresh the entry the test is about to age.
      let seen = -1;
      await expect
        .poll(
          async () => {
            const settled = seen === requested.length;
            seen = requested.length;
            await waitRealTime(PREFETCH_QUIET_MS);
            return settled;
          },
          { timeout: PREFETCH_TIMEOUT_MS },
        )
        .toBe(true);
      await page.clock.runFor(STALE_AFTER_MS);
      // The shell refreshes what expired while the browser is idle. Give that
      // work time to finish, as a person reaching for the sidebar would.
      await waitRealTime(REFRESH_SETTLE_MS);
      await delayServerRenders(page);
      await recordNavigationTiming(page);

      await link.click();
      await page.waitForURL((url) => url.pathname === pathname);
      return readClickToCommitMs(page);
    },
    testInfo,
  });
});

// Every page load queues the prefetches of the links on it. A click in the
// first moments after the shell appears must not wait behind them.
test('a sidebar click right after the shell appears paints without waiting for a server render', async ({
  authenticatedPage: page,
}, testInfo) => {
  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  await mockLibraryData(page);
  await delayServerRenders(page);

  await expectCommitWithinBudget({
    budgetMs: KEPT_WARM_BUDGET_MS,
    label: (elapsedMs) =>
      `${elapsedMs}ms ${EARLY_CLICK_DELAY_MS}ms after the shell appeared`,
    measure: async () => {
      await page.goto(
        createBrandAppRoute('test-org', 'brand-1', APP_ROUTES.LIBRARY.ASSETS),
      );
      const { href, link } = await pickSidebarDestination(page);
      const pathname = href.split('?')[0];
      await waitRealTime(EARLY_CLICK_DELAY_MS);
      await recordNavigationTiming(page);

      await link.click();
      await page.waitForURL((url) => url.pathname === pathname);
      return readClickToCommitMs(page);
    },
    testInfo,
  });
});

// The shell's own destinations (app sidebar, module menus and the topbar's Apps link) are
// what people click first, so their prefetches go out before any link in the
// page content.
test('the first prefetches after the shell paints are for the shell, not the page content', async ({
  authenticatedPage: page,
}) => {
  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  await mockLibraryData(page);
  await page.goto(
    createBrandAppRoute('test-org', 'brand-1', APP_ROUTES.LIBRARY.ASSETS),
  );
  await expect(page.getByTestId('sidebar-shell').first()).toBeVisible();
  await expect(page.getByTestId('app-sidebar')).toBeVisible();
  const windowMs = FIRST_SECOND_MS + PREFETCH_QUIET_MS;
  // Count from the first prefetch, in the browser's own time. The sidebar then
  // asks again for every destination it can open (1.5s after it mounts, among
  // them items that are not on screen), which is not the first second. Wait
  // until the whole window has finished so every request started in it has
  // been recorded.
  await expect
    .poll(
      async () => {
        const { now, requests } = await timedPrefetches(page);
        const firstAt = Math.min(...requests.map((request) => request.start));
        return requests.length > 0 && now - firstAt >= windowMs;
      },
      { timeout: PREFETCH_TIMEOUT_MS },
    )
    .toBe(true);
  const { requests } = await timedPrefetches(page);
  const firstAt = Math.min(...requests.map((request) => request.start));
  const firstSecond = [
    ...new Set(
      requests
        .filter((request) => request.start - firstAt <= FIRST_SECOND_MS)
        .map((request) => request.pathname),
    ),
  ];

  const hrefsWithin = (selector: string) =>
    page
      .locator(selector)
      .evaluateAll((links) =>
        links.map((link) => (link.getAttribute('href') ?? '').split('?')[0]),
      );
  const sectionHrefs = await hrefsWithin('[data-testid="app-sidebar"] a[href]');
  await openMainMenu(page);
  await page.getByTestId('app-sidebar-more').click();
  const shellPaths = new Set([
    ...sectionHrefs,
    ...(await hrefsWithin('[data-testid="app-sidebar"] a[href]')),
    ...(await hrefsWithin('[data-testid^="app-sidebar-more-item"][href]')),
  ]);

  expect(firstSecond.filter((pathname) => !shellPaths.has(pathname))).toEqual(
    [],
  );
});
