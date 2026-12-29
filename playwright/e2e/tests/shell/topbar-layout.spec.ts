import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import { expectEmptyProjectLayout } from '../../utils/agent-output-layout';
import { brandPath } from '../../utils/app-chrome';
import { assertRouteRenders } from '../../utils/route-assertions';
import { sidePanelToggle } from '../../utils/side-panel';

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
 * Every page has the same columns, each with its own header row: the menu's
 * controls and the organization and brand switchers on the left, the
 * breadcrumb naming the page and the page's controls in the middle, and the
 * side panel's toggle in the window's right corner.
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
      const togglesBox = await authenticatedPage
        .getByTestId('topbar-side-panel-toggle')
        .boundingBox();
      if (!rowBox || !breadcrumbBox || !trailingBox || !togglesBox) {
        throw new Error('The top bar did not lay out');
      }

      // The icons end at the trailing edge of the window (its padding is 8px)...
      expect(togglesBox.x + togglesBox.width).toBeGreaterThan(1440 - 24);
      expect(togglesBox.x - (trailingBox.x + trailingBox.width)).toBeLessThan(
        24,
      );
      // ...and the breadcrumb never sits on top of them.
      expect(breadcrumbBox.x + breadcrumbBox.width).toBeLessThanOrEqual(
        trailingBox.x,
      );
    });
  }

  test('runs the columns to the window edges, each from the top', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 800, width: 1440 });
    await assertRouteRenders(page, brandPath(APP_ROUTES.LIBRARY.IMAGES));

    const menu = page.getByTestId('desktop-sidebar-rail');
    const panel = page.locator('#workspace-context-inspector');
    const switcher = page.getByTestId('scope-switcher-trigger');
    const boxOf = async (locator: Locator) => {
      const box = await locator.boundingBox();
      if (!box) {
        throw new Error('The column did not lay out');
      }
      return box;
    };

    // The menu is a full column, and holds the switcher.
    await expect(menu.getByTestId('scope-switcher-trigger')).toBeVisible({
      timeout: 15_000,
    });
    expect(await boxOf(menu)).toMatchObject({ height: 800, x: 0, y: 0 });

    // So is the side panel once open, and the page's controls end where it
    // starts.
    const toggle = sidePanelToggle(page);
    await expect(toggle).toBeEnabled();
    const closedToggle = await boxOf(toggle);
    await toggle.click();
    await expect(page.getByTestId('side-panel-list')).toBeVisible();
    const panelBox = await boxOf(panel);
    expect(panelBox).toMatchObject({ height: 800, y: 0 });
    expect(panelBox.x + panelBox.width).toBe(1440);
    const controls = await boxOf(
      page.getByTestId('app-protected-topbar-trailing'),
    );
    expect(controls.x + controls.width).toBeLessThanOrEqual(panelBox.x);
    // Its toggle stays under the pointer.
    expect((await boxOf(toggle)).x).toBe(closedToggle.x);

    // With the menu closed, its toggle and the switcher move to the page's row.
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await expect(
      page.getByRole('button', { name: 'Expand sidebar' }),
    ).toBeVisible();
    await expect(
      page
        .getByTestId('app-protected-topbar-inner')
        .getByTestId('scope-switcher-trigger'),
    ).toBeVisible();
    await expect(switcher).toHaveCount(1);
  });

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
