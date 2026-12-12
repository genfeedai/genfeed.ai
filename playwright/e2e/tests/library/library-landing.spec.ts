import { IngredientCategory, LibraryShelf } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createLibraryShelfRoute,
} from '@genfeedai/contracts/constants';
import {
  mockActiveSubscription,
  mockContentLibrary,
  mockLibraryData,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { openFilterFacet } from '../../utils/filter-menu';
import { waitForIngredientsRead } from '../../utils/ingredients-requests';
import { assertRouteRenders } from '../../utils/route-assertions';

/**
 * The Library is one asset browser read along three orthogonal axes: type
 * (chips), shelf (generation state), and folder (where a person filed it).
 * These specs guard the axes staying independent — the regression that keeps
 * biting is one axis silently clearing another.
 */
const BRAND = '/test-org/brand-1';

const brandRoute = (route: string): string => `${BRAND}${route}`;

test.describe('Library', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockLibraryData(authenticatedPage);
    await mockContentLibrary(authenticatedPage, 'videos', 3);
  });

  test('opens the Library Overview at the Library root (#5502)', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(
      authenticatedPage,
      brandRoute(APP_ROUTES.LIBRARY.OVERVIEW),
    );

    await expect(
      authenticatedPage.getByRole('heading', {
        name: 'Recent assets',
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Storage', { exact: true }),
    ).toHaveCount(0);
    await expect(
      authenticatedPage.getByRole('link', { name: 'Review assets' }),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('link', { name: 'Assets', exact: true }),
    ).toBeVisible();
  });

  test('lists library places and keeps shelves and trash out of the sidebar', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(
      authenticatedPage,
      brandRoute(APP_ROUTES.LIBRARY.ASSETS),
    );

    const rail = authenticatedPage.getByTestId('desktop-sidebar-rail');

    // #5502: Recent and Starred are a toolbar filter, not navigation.
    for (const label of ['Overview', 'Assets', 'Imported', 'References']) {
      await expect(
        rail.getByRole('link', { name: label, exact: true }),
      ).toBeVisible();
    }
    for (const label of ['Recent', 'Starred', 'Characters']) {
      await expect(rail.getByRole('link', { name: label })).toHaveCount(0);
    }

    await expect(rail.getByText('Shelves')).toHaveCount(0);
    await expect(rail.getByRole('link', { name: 'Trash' })).toHaveCount(0);
    await expect(rail.getByRole('link', { name: 'Unsorted' })).toHaveCount(0);
    // Status and Show stay on the assets page, as facets of the Filters menu
    // (#7567).
    const filters = authenticatedPage.getByRole('button', {
      name: 'Filters',
      exact: true,
    });
    await expect(filters).toBeVisible();
    await filters.click();
    await expect(
      authenticatedPage.getByRole('menuitem', { name: /^Status/ }),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('menuitem', { name: /^Show/ }),
    ).toBeVisible();
    // Teammate review is one more facet of the same menu (#9948), never a tab.
    await expect(
      authenticatedPage.getByRole('menuitem', { name: /^Review/ }),
    ).toBeVisible();
  });

  test('filters by review state from the Filters menu and keeps it in the URL (#9948)', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(
      authenticatedPage,
      `${brandRoute(APP_ROUTES.LIBRARY.ASSETS)}?categories=IMAGE`,
    );

    const review = await openFilterFacet(authenticatedPage, 'Review');
    for (const name of [
      'Any review state',
      'In review',
      'Changes requested',
      'Approved',
    ]) {
      await expect(
        review.getByRole('menuitemradio', { name, exact: true }),
      ).toBeVisible();
    }
    const read = authenticatedPage.waitForRequest(
      (request) =>
        request.method() === 'GET' &&
        new URL(request.url()).pathname.endsWith('/ingredients') &&
        new URL(request.url()).searchParams.get('review') === 'in_review',
    );
    await review
      .getByRole('menuitemradio', { name: 'In review', exact: true })
      .click();
    await read;

    // The review state composes with the other axes instead of replacing them.
    await authenticatedPage.waitForURL(
      (url) => url.searchParams.get('review') === 'in_review',
    );
    expect(
      new URL(authenticatedPage.url()).searchParams.get('categories'),
    ).toBe('IMAGE');
  });

  test('keeps a shelf selected across a reload', async ({
    authenticatedPage,
  }) => {
    const shelfRoute = brandRoute(
      createLibraryShelfRoute(LibraryShelf.NEEDS_REVIEW),
    );

    await assertRouteRenders(authenticatedPage, shelfRoute);
    await authenticatedPage.reload({ waitUntil: 'domcontentloaded' });

    const actual = new URL(authenticatedPage.url());
    expect(actual.pathname).toBe(
      new URL(shelfRoute, 'http://localhost').pathname,
    );
    expect(actual.searchParams.get('shelf')).toBe(LibraryShelf.NEEDS_REVIEW);
    await expect(authenticatedPage.locator('[data-nextjs-dialog]')).toHaveCount(
      0,
    );
  });

  test('composes the folder and type axes in one URL', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(
      authenticatedPage,
      `${brandRoute(APP_ROUTES.LIBRARY.ASSETS)}?folder=folder-1&categories=VIDEO`,
    );

    const url = new URL(authenticatedPage.url());

    expect(url.searchParams.get('folder')).toBe('folder-1');
    expect(url.searchParams.get('categories')).toBe('VIDEO');
  });

  test('serves Recent and Starred as filters and Trash as a page', async ({
    authenticatedPage,
  }) => {
    for (const route of [
      APP_ROUTES.LIBRARY.RECENT,
      APP_ROUTES.LIBRARY.STARRED,
      APP_ROUTES.LIBRARY.TRASH,
    ]) {
      await assertRouteRenders(authenticatedPage, brandRoute(route));

      const expected = new URL(brandRoute(route), authenticatedPage.url());
      const actual = new URL(authenticatedPage.url());
      expect(actual.pathname).toBe(expected.pathname);
      expect(actual.search).toBe(expected.search);
    }
  });

  test('serves a type as ?type= on All assets', async ({
    authenticatedPage,
  }) => {
    // `?type=video` seeds that type's categories into the library read.
    const videosRead = waitForIngredientsRead(authenticatedPage, [
      IngredientCategory.VIDEO,
      IngredientCategory.VIDEO_EDIT,
    ]);
    await assertRouteRenders(
      authenticatedPage,
      brandRoute(APP_ROUTES.LIBRARY.VIDEOS),
    );
    await videosRead;

    // One type is `?type=` on All assets, not a `categories` list.
    const actual = new URL(authenticatedPage.url());
    expect(actual.pathname).toBe(
      new URL(brandRoute(APP_ROUTES.LIBRARY.ASSETS), actual).pathname,
    );
    expect(actual.searchParams.get('type')).toBe('video');
    expect(actual.searchParams.getAll('categories')).toEqual([]);
    await expect(
      authenticatedPage.getByRole('link', { name: 'Assets', exact: true }),
    ).toBeVisible();
  });
});
