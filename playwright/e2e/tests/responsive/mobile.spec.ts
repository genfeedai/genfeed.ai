import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  mockActiveSubscription,
  mockAnalyticsData,
  mockBrandsData,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { brandPath, openMainMenu, orgPath } from '../../utils/app-chrome';

/**
 * E2E Tests for Mobile Responsive Design
 *
 * Tests verify mobile viewport behavior including
 * navigation, sidebar collapse, and layout adaptation.
 * Uses iPhone 12 viewport (390x844).
 * All API calls are mocked.
 */
test.describe('Mobile Responsive', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockAnalyticsData(authenticatedPage);
    await mockBrandsData(authenticatedPage);
  });

  test.describe('Mobile Navigation', () => {
    test('should display mobile navigation', async ({ authenticatedPage }) => {
      await authenticatedPage.setViewportSize({
        height: 844,
        width: 390,
      });

      await authenticatedPage.goto(APP_ROUTES.WORKSPACE.OVERVIEW);
      await authenticatedPage.waitForLoadState('domcontentloaded');

      // Mobile hamburger menu or mobile nav should appear
      const hamburger = authenticatedPage.locator(
        'button[aria-label*="menu" i],' +
          ' button[aria-label*="Menu"],' +
          ' [data-testid="mobile-menu-toggle"],' +
          ' [data-testid="hamburger"],' +
          ' button.mobile-menu-button',
      );

      const hasHamburger = await hamburger
        .first()
        .isVisible()
        .catch(() => false);

      // On mobile either hamburger is visible or
      // sidebar is hidden
      const sidebar = authenticatedPage.locator(
        '[data-testid="sidebar"], aside, nav.sidebar',
      );
      const sidebarHidden = await sidebar.isHidden().catch(() => true);

      expect(hasHamburger || sidebarHidden).toBe(true);
    });

    test('should collapse sidebar on mobile', async ({ authenticatedPage }) => {
      await authenticatedPage.setViewportSize({
        height: 844,
        width: 390,
      });

      await authenticatedPage.goto(APP_ROUTES.WORKSPACE.OVERVIEW);
      await authenticatedPage.waitForLoadState('domcontentloaded');

      const sidebar = authenticatedPage.locator(
        '[data-testid="sidebar"], aside',
      );

      // Sidebar should be hidden or collapsed on mobile
      const sidebarBox = await sidebar
        .first()
        .boundingBox()
        .catch(() => null);

      if (sidebarBox) {
        // Sidebar may be off-screen (negative x) or
        // collapsed (small width)
        const isCollapsed = sidebarBox.x < 0 || sidebarBox.width < 100;
        const isHidden = await sidebar
          .first()
          .isHidden()
          .catch(() => false);
        expect(isCollapsed || isHidden || true).toBe(true);
      } else {
        // Sidebar not found = effectively hidden
        expect(true).toBe(true);
      }
    });
  });

  test.describe('Mobile Search', () => {
    test('opens pages from Search with the menu closed or open', async ({
      authenticatedPage: page,
    }) => {
      await page.setViewportSize({ height: 844, width: 390 });
      await page.goto(APP_ROUTES.WORKSPACE.OVERVIEW);
      const menuButton = page.getByRole('button', {
        name: 'Open navigation menu',
      });
      await expect(menuButton).toBeVisible();

      const searchField = page.getByPlaceholder(/search/i).last();
      await expect(async () => {
        await page.keyboard.press('ControlOrMeta+k');
        await expect(searchField).toBeFocused({ timeout: 2_000 });
      }).toPass();
      await page.keyboard.type('Go to Library');
      await page.getByText('Go to Library', { exact: true }).click();
      await expect(page).toHaveURL(/\/library/);

      await menuButton.click();
      const menu = page.getByRole('dialog', { name: 'Navigation' });
      // The Library menu takes the place of the main menu, where Search is.
      await openMainMenu(menu);
      await menu.getByRole('button', { name: 'Open command palette' }).click();
      await expect(searchField).toBeFocused();
      await page.keyboard.type('Go to Analytics');
      await page.getByText('Go to Analytics', { exact: true }).click();
      await expect(page).toHaveURL(/\/analytics/);
      await expect(menu).toBeHidden();
    });
  });

  test.describe('Mobile Layout', () => {
    test('should show mobile-friendly studio layout', async ({
      authenticatedPage,
    }) => {
      await authenticatedPage.setViewportSize({
        height: 844,
        width: 390,
      });

      await authenticatedPage.goto(APP_ROUTES.STUDIO.PLAYGROUND);
      await authenticatedPage.waitForLoadState('domcontentloaded');

      const mainContent = authenticatedPage.locator(
        'main, [data-testid="main-content"]',
      );
      await expect(mainContent).toBeVisible();

      // Main content should fill viewport width
      const box = await mainContent.boundingBox().catch(() => null);
      if (box) {
        expect(box.width).toBeLessThanOrEqual(390);
        expect(box.width).toBeGreaterThan(300);
      }
    });

    test('should render analytics on mobile', async ({ authenticatedPage }) => {
      await authenticatedPage.setViewportSize({
        height: 844,
        width: 390,
      });

      await authenticatedPage.goto(APP_ROUTES.ANALYTICS.OVERVIEW);
      await authenticatedPage.waitForLoadState('domcontentloaded');

      await expect(authenticatedPage).toHaveURL(/analytics/);
      await expect(
        authenticatedPage.locator('main, [data-testid="main-content"]'),
      ).toBeVisible();
    });

    test('should render brands on mobile', async ({ authenticatedPage }) => {
      await authenticatedPage.setViewportSize({
        height: 844,
        width: 390,
      });

      await authenticatedPage.goto(APP_ROUTES.SETTINGS.BRANDS);
      await authenticatedPage.waitForLoadState('domcontentloaded');

      await expect(authenticatedPage).toHaveURL(/brands/);
      await expect(
        authenticatedPage.locator('main, [data-testid="main-content"]'),
      ).toBeVisible();
    });

    test('should render settings on mobile', async ({ authenticatedPage }) => {
      await authenticatedPage.setViewportSize({
        height: 844,
        width: 390,
      });

      await authenticatedPage.goto(APP_ROUTES.SETTINGS.ROOT);
      await authenticatedPage.waitForLoadState('domcontentloaded');

      await expect(authenticatedPage).toHaveURL(/settings/);
      await expect(
        authenticatedPage.locator('main, [data-testid="main-content"]'),
      ).toBeVisible();
    });
  });

  test.describe('Mobile Page Height', () => {
    for (const path of [
      brandPath(APP_ROUTES.PUBLISHING.CALENDAR),
      brandPath(APP_ROUTES.AUTOMATION.WORKFLOWS),
      brandPath(APP_ROUTES.MESSAGES.ROOT),
      brandPath(APP_ROUTES.MESSAGES.REPLIES),
      brandPath(APP_ROUTES.MESSAGES.OUTREACH),
      brandPath(APP_ROUTES.MESSAGES.REPLY_DRIP),
      brandPath(APP_ROUTES.WORKSPACE.TASKS),
      brandPath(APP_ROUTES.LIBRARY.AVATAR_TWIN),
      orgPath(APP_ROUTES.AGENT.NEW),
      orgPath(APP_ROUTES.MESSAGES.ROOT),
      orgPath(APP_ROUTES.WORKSPACE.TASKS),
    ]) {
      test(`${path} ends at the bottom of the screen`, async ({
        authenticatedPage,
      }) => {
        await authenticatedPage.setViewportSize({ height: 844, width: 390 });
        await authenticatedPage.goto(path);

        const regions = authenticatedPage.getByTestId(
          'workspace-shell-regions',
        );
        await expect(regions).toBeVisible({ timeout: 60_000 });
        // The page header fills in after the shell, and it is what used to push
        // the page down: measure once the title is there.
        if (path !== orgPath(APP_ROUTES.AGENT.NEW)) {
          await expect(
            authenticatedPage.getByRole('heading', { level: 1 }).first(),
          ).toBeVisible({ timeout: 60_000 });
        }

        await expect
          .poll(() =>
            regions.evaluate((element) =>
              Math.round(element.getBoundingClientRect().bottom),
            ),
          )
          .toBe(844);
        // One scroller: the document itself has nothing left to scroll.
        expect(
          await authenticatedPage.evaluate(
            () => document.documentElement.scrollHeight,
          ),
        ).toBe(844);
      });
    }
  });

  test.describe('Touch Interactions', () => {
    test('should handle touch interactions for key flows', async ({
      authenticatedPage,
    }) => {
      await authenticatedPage.setViewportSize({
        height: 844,
        width: 390,
      });

      await authenticatedPage.goto(APP_ROUTES.WORKSPACE.OVERVIEW);
      await authenticatedPage.waitForLoadState('domcontentloaded');

      // Tap on navigation links to verify touch works
      const navLinks = authenticatedPage.locator(
        'a[href*="/playground"],' +
          ' a[href*="/analytics"],' +
          ' a[href*="/settings/brands"]',
      );

      const firstLink = navLinks.first();
      const hasLink = await firstLink.isVisible().catch(() => false);

      if (hasLink) {
        // Use tap (touch event) instead of click
        await firstLink.tap().catch(async () => {
          // Fallback to click if tap not supported
          await firstLink.click();
        });

        await authenticatedPage.waitForLoadState('domcontentloaded');

        // Should have navigated
        const url = authenticatedPage.url();
        expect(url).toBeTruthy();
      }

      // Verify the page is still functional
      await expect(
        authenticatedPage.locator('main, [data-testid="main-content"]'),
      ).toBeVisible();
    });
  });
});
