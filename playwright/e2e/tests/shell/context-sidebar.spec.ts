import { brandPath } from '@e2e/utils/app-chrome';
import { IngredientCategory } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page, Route } from '@playwright/test';
import { playwrightApiEndpoint } from '../../config/environment';
import {
  mockActiveSubscription,
  mockLibraryData,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import {
  buildProtectedAppBootstrapPayload,
  generateMockOrganizationSettings,
} from '../../utils/api-interceptor';
import { expectNoErrorOverlay } from '../../utils/route-assertions';
import { openSidePanelTab, sidePanelToggle } from '../../utils/side-panel';

/**
 * The Details tab of the side panel is selection-driven: selecting an asset
 * opens it with the asset's detail, and closing it deselects. The other tabs
 * stay open behind it. Studio's asset panel is the reference registration.
 *
 * @module context-sidebar.spec
 */

const ASSET_ID = 'studio-asset-e2e-1';
const ASSET_PROMPT = 'Sunlit studio portrait for the spring launch';

async function mockStudioGallery(page: Page): Promise<void> {
  const settings = generateMockOrganizationSettings({
    moduleOverrides: { playground: true },
  });
  await page.route(`${playwrightApiEndpoint}/auth/bootstrap**`, (route) =>
    route.fulfill({
      json: { ...buildProtectedAppBootstrapPayload(), settings },
    }),
  );
  await page.route(
    `${playwrightApiEndpoint}/organizations/*/settings**`,
    (route) =>
      route.fulfill({
        json: {
          data: {
            attributes: settings,
            id: settings.id,
            type: 'organization-settings',
          },
        },
      }),
  );

  const fulfill = async (route: Route): Promise<void> => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }

    const { pathname } = new URL(route.request().url());
    // Used in / History relations for the selected asset.
    if (/\/ingredients\/[^/]+\/(posts|children)$/.test(pathname)) {
      await route.fulfill({
        body: JSON.stringify({ data: [] }),
        contentType: 'application/json',
        status: 200,
      });
      return;
    }

    await route.fulfill({
      body: JSON.stringify({
        data: [
          {
            attributes: {
              brandId: 'brand-1',
              category: IngredientCategory.IMAGE,
              cdnUrl: 'https://cdn.genfeed.ai/mock/studio-portrait.jpg',
              createdAt: '2026-09-20T10:00:00.000Z',
              height: 1024,
              metadata: { model: 'flux-dev' },
              prompt: ASSET_PROMPT,
              status: 'GENERATED',
              width: 1024,
            },
            id: ASSET_ID,
            type: 'ingredients',
          },
        ],
        meta: { page: 1, pageSize: 50, totalCount: 1 },
      }),
      contentType: 'application/json',
      status: 200,
    });
  };

  await page.route('**/api.genfeed.ai/v1/ingredients**', fulfill);
  await page.route('**/v1/ingredients**', fulfill);
}

async function openStudioList(page: Page): Promise<void> {
  await page.goto(brandPath(APP_ROUTES.STUDIO.PLAYGROUND), {
    waitUntil: 'domcontentloaded',
  });
  // The gallery is one masonry grid; the card is the click target.
  await expect(page.getByTestId(`studio-asset-${ASSET_ID}`)).toBeVisible();
}

test.describe('Context sidebar — selection driven', () => {
  test.setTimeout(90_000);

  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockStudioGallery(authenticatedPage);
  });

  test('shows no right column until its toggle opens the list of tabs', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 900, width: 1440 });
    await authenticatedPage.goto(brandPath(APP_ROUTES.STUDIO.PLAYGROUND), {
      waitUntil: 'domcontentloaded',
    });

    const panel = authenticatedPage.getByRole('complementary', {
      name: 'Side Panel',
    });
    await expect(panel).toHaveCount(0);

    const toggle = sidePanelToggle(authenticatedPage);
    await expect(toggle).toBeEnabled();
    await toggle.click();
    await expect(panel.getByTestId('side-panel-list')).toBeFocused();
    await expect(panel.getByRole('tab')).toHaveCount(0);

    // A letter opens its entry while the list has focus.
    await authenticatedPage.keyboard.press('n');
    await expect(
      panel.getByRole('tab', { name: 'Notifications' }),
    ).toHaveAttribute('aria-selected', 'true');
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('opens on asset selection and closes on deselect', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 900, width: 1440 });
    await openStudioList(authenticatedPage);

    const contextSidebar = authenticatedPage.getByRole('complementary', {
      name: 'Side Panel',
    });
    await expect(contextSidebar).toHaveCount(0);

    const card = authenticatedPage.getByTestId(`studio-asset-${ASSET_ID}`);
    await card.click();

    await expect(contextSidebar).toBeVisible();
    await expect(card).toHaveAttribute('data-selected', 'true');
    const panel = contextSidebar.getByTestId('studio-playground-inspector');
    await expect(panel).toBeVisible();
    await expect(
      contextSidebar.getByRole('tab', { name: 'Recipe' }),
    ).toHaveAttribute('aria-selected', 'true');
    await expect(
      panel
        .getByRole('group', { name: 'Asset actions' })
        .getByRole('button', { name: 'Ask Agent about this' }),
    ).toBeVisible();
    // Only one right column: Studio no longer paints its own aside.
    await expect(
      authenticatedPage.getByTestId('studio-playground-inspector'),
    ).toHaveCount(1);

    // Closing any of its tabs closes the asset; so does the top bar's toggle.
    await expect(
      contextSidebar.getByRole('button', { name: 'Close Image' }),
    ).toBeVisible();
    await sidePanelToggle(authenticatedPage).click();

    await expect(contextSidebar).toHaveCount(0);
    await expect(
      authenticatedPage.getByTestId('studio-playground-inspector'),
    ).toHaveCount(0);
    await expect(card).toHaveAttribute('data-selected', 'false');
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('hands the selected asset to the agent dock without leaving Studio', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 900, width: 1440 });
    await openStudioList(authenticatedPage);
    const studioUrl = authenticatedPage.url();

    await authenticatedPage.getByTestId(`studio-asset-${ASSET_ID}`).click();
    await authenticatedPage
      .getByRole('group', { name: 'Asset actions' })
      .getByRole('button', { name: 'Ask Agent about this' })
      .click();

    const dock = authenticatedPage.getByRole('tabpanel', { name: 'Chat' });
    await expect(dock).toBeVisible();
    await expect(
      dock.getByLabel(`Referenced content: ${ASSET_PROMPT}`),
    ).toBeVisible();
    expect(authenticatedPage.url()).toBe(studioUrl);
  });

  test('closes details from inside the sidebar and reopens from the asset', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 900, width: 1440 });
    await openStudioList(authenticatedPage);
    const card = authenticatedPage.getByTestId(`studio-asset-${ASSET_ID}`);
    await card.click();
    const contextSidebar = authenticatedPage.getByRole('complementary', {
      name: 'Side Panel',
    });
    await expect(
      contextSidebar.getByTestId('studio-playground-inspector'),
    ).toBeVisible();
    const toggle = sidePanelToggle(authenticatedPage);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await toggle.click();
    await expect(card).toHaveAttribute('data-selected', 'false');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await card.click();
    await expect(
      contextSidebar.getByTestId('studio-playground-inspector'),
    ).toBeVisible();
  });

  test('keeps tabs open behind the selection and across pages', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await openStudioList(page);
    await openSidePanelTab(page, 'Notifications');
    await openSidePanelTab(page, 'Chat');
    await page.getByTestId(`studio-asset-${ASSET_ID}`).click();

    const panel = page.getByRole('complementary', { name: 'Side Panel' });
    const tab = (name: string) => panel.getByRole('tab', { exact: true, name });
    // The asset's three views lead, then the two open tools.
    await expect(panel.getByRole('tab')).toHaveCount(5);
    await expect(tab('Recipe')).toHaveAttribute('aria-selected', 'true');
    await expect(panel.getByTestId('side-panel-details')).toBeVisible();
    // Only the tab in front shows its name.
    await expect(tab('Recipe')).toHaveText('Recipe');
    await expect(tab('Chat')).toHaveText('');

    await tab('Chat').click();
    await expect(panel.getByTestId('agent-dock')).toBeVisible();
    await panel.getByTestId('side-panel-chat-history').click();
    await expect(panel.getByTestId('agent-dock-history')).toBeVisible();
    await panel.getByTestId('side-panel-chat-back').click();

    // Closing the last tabs leaves the list.
    await panel.getByRole('button', { name: 'Close Chat' }).click();
    await expect(tab('Notifications')).toHaveAttribute('aria-selected', 'true');
    await panel.getByRole('button', { name: 'Close Notifications' }).click();
    await panel.getByRole('button', { name: 'Close Image' }).click();
    await expect(panel.getByTestId('side-panel-list')).toBeVisible();
    await expectNoErrorOverlay(page);
  });

  test('opens the phone drawer on a tap and deselects when dismissed', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 844, width: 390 });
    await openStudioList(authenticatedPage);

    const card = authenticatedPage.getByTestId(`studio-asset-${ASSET_ID}`);
    await card.click();

    const drawer = authenticatedPage.getByRole('dialog', {
      name: 'Side Panel',
    });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('tab')).toHaveCount(3);
    await expect(
      drawer.getByTestId('studio-playground-inspector'),
    ).toBeVisible();
    await expect(
      drawer.getByTestId('studio-playground-inspector'),
    ).toBeVisible();

    await authenticatedPage.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
    await expect(card).toHaveAttribute('data-selected', 'false');
  });

  test('opens Library asset details from the tile and keeps bulk selection independent of close', async ({
    authenticatedPage,
  }) => {
    await mockLibraryData(authenticatedPage);
    await authenticatedPage.setViewportSize({ height: 900, width: 1440 });
    await authenticatedPage.goto(brandPath(APP_ROUTES.LIBRARY.IMAGES), {
      waitUntil: 'domcontentloaded',
    });

    const selectToggle = authenticatedPage.getByTestId(
      'masonry-select-ingredient-image-1',
    );
    const tile = authenticatedPage.getByTestId(
      'masonry-ingredient-ingredient-image-1',
    );
    const contextSidebar = authenticatedPage.getByRole('complementary', {
      name: 'Side Panel',
    });
    await expect(selectToggle).toHaveAttribute('aria-pressed', 'false');
    await expect(contextSidebar).toHaveCount(0);

    // The select control stays opacity-0 on a hover-capable pointer until the
    // tile group is hovered. Playwright refuses to hover a hidden target, so
    // reveal it from the tile the way a pointer does.
    await tile.hover();
    await expect(selectToggle).toBeVisible();
    await selectToggle.click();
    await expect(selectToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(contextSidebar).toHaveCount(0);

    await tile.click();
    await expect(contextSidebar).toBeVisible();
    await expect(contextSidebar.getByLabel('Asset details')).toBeVisible();
    await expect(
      contextSidebar.getByRole('button', { name: 'Close Product Photo' }),
    ).toBeVisible();
    await expect(selectToggle).toHaveAttribute('aria-pressed', 'true');

    await sidePanelToggle(authenticatedPage).click();

    await expect(contextSidebar).toHaveCount(0);
    await expect(selectToggle).toHaveAttribute('aria-pressed', 'true');

    await selectToggle.click();
    await expect(selectToggle).toHaveAttribute('aria-pressed', 'false');
    await expect(contextSidebar).toHaveCount(0);
  });

  test('keeps the Details of a Library asset when the panel is reopened and on other pages', async ({
    authenticatedPage: page,
  }, testInfo) => {
    await mockLibraryData(page);
    await page.route('**/ingredients/*/review-requests', (route) =>
      route.fulfill({ json: { data: [] } }),
    );
    await page.setViewportSize({ height: 900, width: 1440 });
    await page.goto(brandPath(APP_ROUTES.LIBRARY.IMAGES), {
      waitUntil: 'domcontentloaded',
    });
    await page.getByTestId('masonry-ingredient-ingredient-image-1').click();
    const panel = page.getByRole('complementary', { name: 'Side Panel' });
    const details = panel.getByLabel('Asset details');
    await expect(details).toBeVisible();

    await sidePanelToggle(page).click();
    await expect(panel).toHaveCount(0);
    await sidePanelToggle(page).click();
    await expect(details).toBeVisible();

    // A link inside the app: a full load would start without a selection.
    await page
      .locator(`a[href$="${brandPath(APP_ROUTES.LIBRARY.OVERVIEW)}"]`)
      .first()
      .click();
    await page.waitForURL(`**${APP_ROUTES.LIBRARY.OVERVIEW}`);
    await expect(details).toBeVisible();
    await expect(
      panel.getByRole('tab', { name: 'Product Photo' }),
    ).toHaveAttribute('aria-selected', 'true');
    await testInfo.attach('details-on-library-overview', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await panel.getByRole('button', { name: 'Close Product Photo' }).click();
    await expect(details).toHaveCount(0);
    await expectNoErrorOverlay(page);
  });
});
