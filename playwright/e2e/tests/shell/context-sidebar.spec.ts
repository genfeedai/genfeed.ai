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

/**
 * The shell's context sidebar is selection-driven: selecting an asset opens
 * it with the asset's detail, closing it deselects, and nothing selected
 * means no sidebar. Studio's asset panel is the reference registration.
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

  test('shows no right column while nothing is selected, with Context in the topbar', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 900, width: 1440 });
    await authenticatedPage.goto(brandPath(APP_ROUTES.STUDIO.PLAYGROUND), {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      authenticatedPage.getByRole('complementary', {
        name: 'Side panel',
      }),
    ).toHaveCount(0);
    const contextToggle = authenticatedPage.getByTestId(
      'topbar-context-toggle',
    );
    await expect(contextToggle).toBeVisible();
    await expect(contextToggle).toBeDisabled();
    await contextToggle.hover({ force: true });
    await expect(authenticatedPage.getByRole('tooltip')).toHaveText(
      'No sidebar available on this page.',
    );
    // The legacy agent inspector and its tabs are gone.
    await expect(
      authenticatedPage.getByRole('complementary', {
        name: 'Workspace inspector',
      }),
    ).toHaveCount(0);
  });

  test('opens on asset selection and closes on deselect', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 900, width: 1440 });
    await openStudioList(authenticatedPage);

    const contextSidebar = authenticatedPage.getByRole('complementary', {
      name: 'Side panel',
    });
    await expect(contextSidebar).toHaveCount(0);

    const card = authenticatedPage.getByTestId(`studio-asset-${ASSET_ID}`);
    await card.click();

    await expect(contextSidebar).toBeVisible();
    await expect(card).toHaveAttribute('data-selected', 'true');
    await expect(
      contextSidebar.getByTestId('context-sidebar-title'),
    ).toHaveText('Image');
    const panel = contextSidebar.getByTestId('studio-playground-inspector');
    await expect(panel).toBeVisible();
    await expect(
      contextSidebar.getByRole('button', { name: 'View: Recipe' }),
    ).toBeVisible();
    await expect(
      panel
        .getByRole('group', { name: 'Asset actions' })
        .getByRole('button', { name: 'Ask Agent about this' }),
    ).toBeVisible();
    // Only one right column: Studio no longer paints its own aside.
    await expect(
      authenticatedPage.getByTestId('studio-playground-inspector'),
    ).toHaveCount(1);

    // The panel has no header or close control of its own: the topbar's
    // Context toggle (the panel icon) closes it.
    await expect(
      contextSidebar.getByTestId('workspace-panel-header'),
    ).toHaveCount(0);
    await expect(
      contextSidebar.getByTestId('workspace-panel-close'),
    ).toHaveCount(0);
    await authenticatedPage.getByTestId('topbar-context-toggle').click();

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

    const dock = authenticatedPage.getByRole('region', { name: 'Agent' });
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
      name: 'Side panel',
    });
    await expect(
      contextSidebar.getByTestId('studio-playground-inspector'),
    ).toBeVisible();
    const contextToggle = authenticatedPage.getByTestId(
      'topbar-context-toggle',
    );
    await expect(contextToggle).toHaveAttribute('aria-expanded', 'true');
    await contextToggle.click();
    await expect(card).toHaveAttribute('data-selected', 'false');
    await expect(contextToggle).toBeDisabled();
    await card.click();
    await expect(
      contextSidebar.getByTestId('studio-playground-inspector'),
    ).toBeVisible();
  });

  test('switches Chat, Context and History from the topbar toggles', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 900, width: 1440 });
    await openStudioList(authenticatedPage);
    await authenticatedPage.getByTestId(`studio-asset-${ASSET_ID}`).click();

    const contextSidebar = authenticatedPage.getByRole('complementary', {
      name: 'Side panel',
    });
    const title = contextSidebar.getByTestId('workspace-panel-title');
    const chatToggle = authenticatedPage.getByTestId(
      'topbar-agent-dock-toggle',
    );
    const contextToggle = authenticatedPage.getByTestId(
      'topbar-context-toggle',
    );
    const contextView = contextSidebar.getByTestId('workspace-agent-context');
    // Context has no header: the topbar toggle names the view.
    await expect(contextView).toBeVisible();
    await expect(title).toHaveCount(0);
    await expect(contextToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(chatToggle).toHaveAttribute('aria-expanded', 'false');

    await chatToggle.click();
    await expect(title).toHaveText('Chat');
    await expect(chatToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(contextToggle).toHaveAttribute('aria-expanded', 'false');

    // History is part of Chat: it opens from the Chat header and keeps the
    // Chat toggle pressed.
    await contextSidebar.getByTestId('workspace-panel-history').click();
    await expect(title).toHaveText('History');
    await expect(chatToggle).toHaveAttribute('aria-expanded', 'true');
    await contextSidebar.getByTestId('workspace-panel-back').click();
    await expect(title).toHaveText('Chat');

    await contextToggle.click();
    await expect(contextView).toBeVisible();
    await expect(title).toHaveCount(0);
    await contextToggle.click();
    await expect(contextSidebar).toHaveCount(0);
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('opens the shared mobile Context panel on a tap and deselects when dismissed', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 844, width: 390 });
    await openStudioList(authenticatedPage);

    const card = authenticatedPage.getByTestId(`studio-asset-${ASSET_ID}`);
    await card.click();

    const drawer = authenticatedPage.getByRole('dialog', { name: 'Agent' });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId('workspace-panel-header')).toHaveCount(0);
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
      name: 'Side panel',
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
      contextSidebar.getByTestId('context-sidebar-title'),
    ).toHaveText('Product Photo');
    await expect(selectToggle).toHaveAttribute('aria-pressed', 'true');

    await authenticatedPage.getByTestId('topbar-context-toggle').click();

    await expect(contextSidebar).toHaveCount(0);
    await expect(selectToggle).toHaveAttribute('aria-pressed', 'true');

    await selectToggle.click();
    await expect(selectToggle).toHaveAttribute('aria-pressed', 'false');
    await expect(contextSidebar).toHaveCount(0);
  });
});
