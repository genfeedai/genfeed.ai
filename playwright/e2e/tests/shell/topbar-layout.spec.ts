import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import { expectEmptyProjectLayout } from '../../utils/agent-output-layout';
import { brandPath } from '../../utils/app-chrome';
import { assertRouteRenders } from '../../utils/route-assertions';

// Client-side navigation, so Next keeps the previous route mounted in a
// hidden React Activity (cacheComponents) the way a user's click does.
async function pushRoute(page: Page, route: string): Promise<void> {
  await page.evaluate((href) => {
    const { next } = window as unknown as {
      next: { router: { push: (href: string) => void } };
    };
    next.router.push(href);
  }, route);
  await page.waitForURL(`**${route}`);
}

/**
 * The top bar keeps one layout on every page: the organization and brand
 * switchers on the leading edge, the breadcrumb naming the page, and the
 * account icons (plugins, notifications, agent) on the trailing edge.
 *
 * Auth and every API call are mocked by the fixtures.
 */

const ROUTES = [
  { label: 'a plain page', route: brandPath(APP_ROUTES.WORKSPACE.OVERVIEW) },
  { label: 'the empty Editor workspace', route: brandPath('/editor') },
];

test.describe('Shell — top bar layout', () => {
  test.setTimeout(90_000);

  for (const { label, route } of ROUTES) {
    test(`shows the breadcrumb and keeps the account icons on the right of ${label}`, async ({
      authenticatedPage,
    }) => {
      await authenticatedPage.setViewportSize({ height: 800, width: 1440 });
      await assertRouteRenders(authenticatedPage, route);

      const row = authenticatedPage.getByTestId('app-protected-topbar-inner');
      const breadcrumb = authenticatedPage
        .getByTestId('app-protected-topbar-breadcrumb')
        .getByRole('navigation', { name: 'Breadcrumb' });
      const trailing = authenticatedPage.getByTestId(
        'app-protected-topbar-trailing',
      );

      await expect(breadcrumb).toBeVisible({ timeout: 15_000 });
      await expect(breadcrumb).not.toBeEmpty();
      await expect(trailing).toBeVisible();

      const rowBox = await row.boundingBox();
      const breadcrumbBox = await breadcrumb.boundingBox();
      const trailingBox = await trailing.boundingBox();
      if (!rowBox || !breadcrumbBox || !trailingBox) {
        throw new Error('The top bar did not lay out');
      }

      // The icons end at the trailing edge of the bar (its padding is 8px)...
      expect(trailingBox.x + trailingBox.width).toBeGreaterThan(
        rowBox.x + rowBox.width - 24,
      );
      // ...and the breadcrumb never sits on top of them.
      expect(breadcrumbBox.x + breadcrumbBox.width).toBeLessThanOrEqual(
        trailingBox.x,
      );
    });
  }

  test('names the Editor page in the top bar, not in the content panel', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 800, width: 1440 });
    await assertRouteRenders(authenticatedPage, brandPath('/editor'));

    await expect(
      authenticatedPage
        .getByTestId('app-protected-topbar-breadcrumb')
        .getByText('Projects', { exact: true }),
    ).toBeVisible({ timeout: 15_000 });
    await expectEmptyProjectLayout(authenticatedPage);
    await expect(
      authenticatedPage.getByTestId('page-header-title'),
    ).toHaveCount(0);
  });

  test('drops the last page title band when leaving for a page without one', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 900, width: 1440 });
    const replies = brandPath(APP_ROUTES.MESSAGES.REPLIES);
    await assertRouteRenders(authenticatedPage, replies);

    const pageHeader = authenticatedPage.getByTestId('page-header');
    await expect(
      pageHeader
        .getByTestId('page-header-title')
        .filter({ hasText: 'Replies' }),
    ).toBeVisible({ timeout: 15_000 });

    // The hidden Replies title and search stay in the header slot; they must
    // not keep an empty band above the next page's panes.
    for (const route of [
      brandPath('/turbo'),
      brandPath(APP_ROUTES.MESSAGES.ROOT),
    ]) {
      await pushRoute(authenticatedPage, route);
      await expect(pageHeader).toBeHidden();

      await pushRoute(authenticatedPage, replies);
      await expect(
        pageHeader
          .getByTestId('page-header-title')
          .filter({ hasText: 'Replies' }),
      ).toBeVisible();
    }
  });
});
