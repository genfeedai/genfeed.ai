import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  mockActiveSubscription,
  mockSkillsCatalog,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { brandPath } from '../../utils/app-chrome';
import { filtersTrigger, openFilterFacet } from '../../utils/filter-menu';

test.describe('Brand Skills settings', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockSkillsCatalog(authenticatedPage);
  });

  test('loads the skills catalog for authenticated users', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(brandPath(APP_ROUTES.SETTINGS.SKILLS), {
      waitUntil: 'domcontentloaded',
    });

    await expect(authenticatedPage).toHaveURL(
      /[?&]settings=brand%2Fskills(?:$|[&#])/,
    );
    await expect(
      authenticatedPage.getByRole('table', { name: 'Catalog', exact: true }),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('YouTube Script Setup').first(),
    ).toBeVisible();
    await authenticatedPage
      .getByText('YouTube Script Setup', { exact: true })
      .click();
    await expect(
      authenticatedPage
        .getByTestId('settings-modal-sidebar')
        .getByRole('button', { name: 'Open sample prompt', exact: true }),
    ).toBeVisible();
  });

  test('covers the whole page with a skill on a phone', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 390 });
    await page.goto(brandPath(APP_ROUTES.SETTINGS.SKILLS), {
      waitUntil: 'domcontentloaded',
    });
    const filters = filtersTrigger(page.getByTestId('settings-modal-page'));
    await expect(filters).toBeVisible();
    const box = await filters.boundingBox();
    if (!box) {
      throw new Error('Expected Filters to show before a skill is open');
    }

    await page.getByText('YouTube Script Setup', { exact: true }).click();
    const detail = page.getByTestId('settings-modal-sidebar');
    await expect(detail).toBeVisible();
    // The control the detail covers must not paint, or take a tap, through it.
    const isCovered = await detail.evaluate(
      (node, point) =>
        node.contains(document.elementFromPoint(point.x, point.y)),
      { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    );
    expect(isCovered).toBe(true);
    // Over the whole window, menu and title bar included, not only the page.
    const windowBox = await page.getByTestId('settings-modal').boundingBox();
    const detailBox = await detail.boundingBox();
    if (!windowBox || !detailBox) {
      throw new Error('Expected the settings window and the skill to show');
    }
    expect(Math.abs(detailBox.y - windowBox.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(detailBox.height - windowBox.height)).toBeLessThanOrEqual(
      2,
    );

    await detail.getByTestId('context-sidebar-close').click();
    await expect(detail).toBeHidden();
  });

  test('search carries the Runs on, Source, Modality and Stage Filters inside its field', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(brandPath(APP_ROUTES.SETTINGS.SKILLS), {
      waitUntil: 'domcontentloaded',
    });

    const search = authenticatedPage.getByPlaceholder('Search skills');
    await expect(search).toBeVisible();
    const field = search.locator('xpath=../..');
    await expect(filtersTrigger(field)).toBeVisible();
    await expect(authenticatedPage.getByRole('combobox')).toHaveCount(0);

    await search.fill('YouTube');
    await expect(search).toHaveValue('YouTube');
    await expect(
      authenticatedPage.getByText('YouTube Script Setup').first(),
    ).toBeVisible();

    for (const facet of ['Runs on', 'Source', 'Modality', 'Stage']) {
      await openFilterFacet(authenticatedPage, facet, field);
      // One Escape closes the whole menu; a second would close the window.
      await authenticatedPage.keyboard.press('Escape');
      await expect(authenticatedPage.getByRole('menu')).toHaveCount(0);
    }
  });

  test('marks a desktop skill and offers Get Desktop instead of a run on web', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(brandPath(APP_ROUTES.SETTINGS.SKILLS), {
      waitUntil: 'domcontentloaded',
    });

    const table = authenticatedPage.getByRole('table', {
      name: 'Catalog',
      exact: true,
    });
    await expect(
      table.getByRole('columnheader', { name: 'Runs on' }),
    ).toBeVisible();
    await expect(table.getByText('Desktop', { exact: true })).toBeVisible();

    await authenticatedPage.getByText('Motion Video', { exact: true }).click();

    const getDesktop = authenticatedPage.getByRole('link', {
      name: 'Get Desktop',
    });
    await expect(getDesktop).toHaveAttribute(
      'href',
      'https://genfeed.ai/desktop',
    );
    await expect(
      authenticatedPage.getByRole('button', { name: 'Run In Terminal' }),
    ).toHaveCount(0);
    await expect(
      authenticatedPage.getByRole('button', { name: 'Open sample prompt' }),
    ).toHaveCount(0);

    await authenticatedPage
      .getByText('YouTube Script Setup', { exact: true })
      .click();
    await expect(
      authenticatedPage.getByRole('link', { name: 'Get Desktop' }),
    ).toHaveCount(0);
  });
});

test.describe('Brand Skills settings — unauthenticated access', () => {
  test('redirects unauthenticated users from the skills page', async ({
    unauthenticatedPage,
  }) => {
    await unauthenticatedPage.goto(APP_ROUTES.SETTINGS.SKILLS, {
      waitUntil: 'domcontentloaded',
    });

    await unauthenticatedPage.waitForURL(/\/login/, { timeout: 15000 });
    expect(unauthenticatedPage.url()).toMatch(/\/login/);
  });
});
