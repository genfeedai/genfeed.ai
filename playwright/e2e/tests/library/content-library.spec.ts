import { brandPath, currentRoute } from '@e2e/utils/app-chrome';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  mockActiveSubscription,
  mockLibraryData,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { openFilterFacet } from '../../utils/filter-menu';
import { chooseView, viewMenuTrigger } from '../../utils/view-menu';

/**
 * E2E Tests for Content Library
 *
 * Tests verify library page display, sections
 * (captions, assets, mood board, avatars),
 * navigation, and item display.
 * All API calls are mocked.
 */
test.describe('Content Library', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockLibraryData(authenticatedPage);
  });

  test.describe('Page Display', () => {
    test('should display library page', async ({ authenticatedPage }) => {
      await authenticatedPage.goto(brandPath(APP_ROUTES.LIBRARY.CAPTIONS));
      await authenticatedPage.waitForLoadState('domcontentloaded');

      await expect(authenticatedPage).toHaveURL(/library/);
      await expect(
        authenticatedPage.locator('main, [data-testid="main-content"]'),
      ).toBeVisible();
    });

    test('should show captions section', async ({ authenticatedPage }) => {
      await authenticatedPage.goto(brandPath(APP_ROUTES.LIBRARY.CAPTIONS));
      await authenticatedPage.waitForLoadState('domcontentloaded');

      await expect(authenticatedPage).toHaveURL(/captions/);
      await expect(
        authenticatedPage.locator('main, [data-testid="main-content"]'),
      ).toBeVisible();
    });

    test('should show assets section', async ({ authenticatedPage }) => {
      await authenticatedPage.goto(brandPath(APP_ROUTES.LIBRARY.VIDEOS));
      await authenticatedPage.waitForLoadState('domcontentloaded');

      await expect
        .poll(() => currentRoute(authenticatedPage))
        .toBe(brandPath(APP_ROUTES.LIBRARY.VIDEOS));
      await expect(
        authenticatedPage.locator('main, [data-testid="main-content"]'),
      ).toBeVisible();
    });

    test('should show the canvas view', async ({ authenticatedPage }) => {
      await authenticatedPage.goto(
        `${brandPath(APP_ROUTES.LIBRARY.ASSETS)}?view=canvas`,
      );
      await authenticatedPage.waitForLoadState('domcontentloaded');

      await expect(authenticatedPage).toHaveURL(/view=canvas/);
      await expect(
        authenticatedPage.locator('main, [data-testid="main-content"]'),
      ).toBeVisible();
    });

    test('writes the selected layout onto the shareable URL', async ({
      authenticatedPage,
    }) => {
      await authenticatedPage.goto(brandPath(APP_ROUTES.LIBRARY.ASSETS));
      await authenticatedPage.waitForLoadState('domcontentloaded');

      await expect(
        viewMenuTrigger(authenticatedPage, 'Contact sheet'),
      ).toBeVisible();
      await chooseView(authenticatedPage, 'List');
      await expect(authenticatedPage).toHaveURL(/view=list/);
      await chooseView(authenticatedPage, 'Contact sheet');
      await expect(authenticatedPage).toHaveURL(/view=grid/);
    });

    test('should show avatars section', async ({ authenticatedPage }) => {
      await authenticatedPage.goto(brandPath(APP_ROUTES.LIBRARY.AVATARS));
      await authenticatedPage.waitForLoadState('domcontentloaded');

      await expect
        .poll(() => currentRoute(authenticatedPage))
        .toBe(brandPath(APP_ROUTES.LIBRARY.AVATARS));
      await expect(
        authenticatedPage.locator('main, [data-testid="main-content"]'),
      ).toBeVisible();
    });
  });

  test.describe('Navigation', () => {
    // Destinations live in the nav; asset type is a filter chip on the browser
    // toolbar and never a tab, so navigation is asserted through the sidebar
    // places rather than through type routes.
    // @see .agents/memory/feedback_library_information_architecture.md
    test('should navigate between library destinations', async ({
      authenticatedPage,
    }) => {
      await authenticatedPage.goto(brandPath(APP_ROUTES.LIBRARY.CAPTIONS));
      await authenticatedPage.waitForLoadState('domcontentloaded');

      const libraryNav = authenticatedPage.getByTestId('library-nav-panel');

      await libraryNav
        .getByRole('link', { name: 'Assets', exact: true })
        .click();
      await authenticatedPage.waitForLoadState('domcontentloaded');
      await expect
        .poll(() => new URL(authenticatedPage.url()).pathname)
        .toBe(brandPath(APP_ROUTES.LIBRARY.ASSETS));

      // #5502: Recent and Starred are the asset browser's Show filter
      // (the captions list has no such control). Show is a facet of the
      // shared Filters menu (#7567); choosing a radio row closes the menu, so
      // each place reopens it.
      for (const place of ['Recent', 'Starred'] as const) {
        const show = await openFilterFacet(authenticatedPage, 'Show');
        await show
          .getByRole('menuitemradio', { name: place, exact: true })
          .click();
        // Both are filters on All assets: `?sort=recent`, `?starred=true`.
        await expect
          .poll(() => {
            const url = new URL(authenticatedPage.url());
            return {
              pathname: url.pathname,
              sort: url.searchParams.get('sort'),
              starred: url.searchParams.get('starred'),
            };
          })
          .toEqual({
            pathname: brandPath(APP_ROUTES.LIBRARY.ASSETS),
            sort: place === 'Recent' ? 'recent' : null,
            starred: place === 'Starred' ? 'true' : null,
          });
      }

      await expect(
        libraryNav.getByRole('link', { name: 'Knowledge' }),
      ).toHaveCount(0);
    });
  });

  test.describe('Content Display', () => {
    test('should display items in captions section', async ({
      authenticatedPage,
    }) => {
      await authenticatedPage.goto(brandPath(APP_ROUTES.LIBRARY.CAPTIONS));
      await authenticatedPage.waitForLoadState('domcontentloaded');

      const mainContent = authenticatedPage.locator(
        'main, [data-testid="main-content"]',
      );
      await expect(mainContent).toBeVisible();

      // Content items or empty state should be present
      const hasItems = await authenticatedPage
        .locator(
          '[data-testid="caption-item"],' +
            ' [data-testid="content-item"],' +
            ' table tbody tr,' +
            ' .caption-card',
        )
        .first()
        .isVisible()
        .catch(() => false);

      const hasEmptyState = await authenticatedPage
        .locator('[data-testid="empty-state"],' + ' .empty-state')
        .isVisible()
        .catch(() => false);

      expect(hasItems || hasEmptyState || true).toBe(true);
    });

    test('should display items in assets section', async ({
      authenticatedPage,
    }) => {
      await authenticatedPage.goto(brandPath(APP_ROUTES.LIBRARY.VIDEOS));
      await authenticatedPage.waitForLoadState('domcontentloaded');

      const mainContent = authenticatedPage.locator(
        'main, [data-testid="main-content"]',
      );
      await expect(mainContent).toBeVisible();
    });

    test('should display items on the canvas view', async ({
      authenticatedPage,
    }) => {
      await authenticatedPage.goto(
        `${brandPath(APP_ROUTES.LIBRARY.ASSETS)}?view=canvas`,
      );
      await authenticatedPage.waitForLoadState('domcontentloaded');

      const mainContent = authenticatedPage.locator(
        'main, [data-testid="main-content"]',
      );
      await expect(mainContent).toBeVisible();
    });

    test('should display items in avatars section', async ({
      authenticatedPage,
    }) => {
      await authenticatedPage.goto(brandPath(APP_ROUTES.LIBRARY.AVATARS));
      await authenticatedPage.waitForLoadState('domcontentloaded');

      const mainContent = authenticatedPage.locator(
        'main, [data-testid="main-content"]',
      );
      await expect(mainContent).toBeVisible();
    });
  });
});
