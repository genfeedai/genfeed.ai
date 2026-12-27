import {
  APP_ROUTES,
  getSettingsLandingPath,
} from '@genfeedai/contracts/constants';
import type { IApiKeyAttributes } from '@genfeedai/contracts/interfaces';
import type { Page, Route } from '@playwright/test';
import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { SettingsPage } from '../../pages/settings.page';
import { generateMockBrand } from '../../utils/api-interceptor';
import { brandPath, orgPath, orgSettingsRoute } from '../../utils/app-chrome';
import {
  chooseFilterOption,
  filtersTrigger,
  openFilterFacet,
} from '../../utils/filter-menu';
import { assertRouteRenders } from '../../utils/route-assertions';

/**
 * E2E Tests for Organization Settings, API keys, Models, Scenes and Brands
 *
 * CRITICAL: All tests use mocked API responses.
 * No real backend calls occur during tests.
 *
 * Every route is a live settings route with the explicit E2E org (or
 * org+brand) slug. Bare `/settings/brands/:id/*` paths render the 404 page —
 * so each test asserts the surface's real content, never just the URL.
 */
const API_KEYS_ROUTE = orgPath(getSettingsLandingPath('organization/api-keys'));
const CONNECTORS_ROUTE = orgPath(
  getSettingsLandingPath('organization/agent-connections'),
);
const GENERAL_ROUTE = orgSettingsRoute(APP_ROUTES.SETTINGS.GENERAL);
const AGENTS_ROUTE = orgSettingsRoute(APP_ROUTES.SETTINGS.AGENTS);
const MODELS_ROUTE = orgSettingsRoute(APP_ROUTES.SETTINGS.MODELS);
const SCENES_ROUTE = orgSettingsRoute(APP_ROUTES.SETTINGS.ELEMENTS_SCENES);
const BRANDS_ROUTE = orgSettingsRoute(APP_ROUTES.SETTINGS.BRANDS);

const API_KEYS_PATTERN = createPlaywrightMockApiRoutePattern('api-keys');
const BRANDS_LIST_PATTERN = createPlaywrightMockApiRoutePattern('brands\\?');
const BRAND_STATS_PATTERN = createPlaywrightMockApiRoutePattern(
  'analytics/brands\\?',
);

async function chooseModelCategory(
  settingsPage: SettingsPage,
  name: RegExp,
): Promise<void> {
  await chooseFilterOption(settingsPage.page, 'Category', name);
}

async function expectModelCategoryChecked(
  settingsPage: SettingsPage,
  name: RegExp,
): Promise<void> {
  const submenu = await openFilterFacet(settingsPage.page, 'Category');
  await expect(submenu.getByRole('menuitemradio', { name })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await settingsPage.page.keyboard.press('Escape');
}

/** Answer the API key list GET; everything else falls back to the mocks. */
async function mockApiKeyList(
  page: Page,
  response: { status: 200; keys: IApiKeyAttributes[] } | { status: 500 },
): Promise<void> {
  await page.route(API_KEYS_PATTERN, async (route: Route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }

    await route.fulfill({
      body: JSON.stringify(
        response.status === 200
          ? {
              data: response.keys.map((attributes, index) => ({
                attributes,
                id: `api-key-${index + 1}`,
                type: 'api-key',
              })),
              meta: { totalCount: response.keys.length },
            }
          : { errors: [{ status: '500', title: 'Internal Server Error' }] },
      ),
      contentType: 'application/json',
      status: response.status,
    });
  });
}

/** Resolves when the catalog list asks the API for models in `category`. */
function waitForModelsCategoryRequest(page: Page, category: string) {
  return page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      request.method() === 'GET' &&
      /\/models\/?$/.test(url.pathname) &&
      (url.searchParams.get('categories') ?? '').split(',').includes(category)
    );
  });
}

test.describe('Settings Connections & Sub-Pages', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
  });

  test.describe('API keys page', () => {
    test('shows the empty list with a Create key action', async ({
      authenticatedPage,
    }) => {
      const settingsPage = new SettingsPage(authenticatedPage);
      await mockApiKeyList(authenticatedPage, { keys: [], status: 200 });

      await settingsPage.goToApiKeys();

      await expect(
        settingsPage.modalPage.getByText('No keys yet'),
      ).toBeVisible();
      await expect(settingsPage.generateApiKeyButton).toBeVisible();
      await expect(
        settingsPage.modalPage.getByText('0 of 10 keys', { exact: true }),
      ).toBeVisible();
    });

    test('lists a key with its last 4 characters and never the key', async ({
      authenticatedPage,
    }) => {
      const settingsPage = new SettingsPage(authenticatedPage);
      await mockApiKeyList(authenticatedPage, {
        keys: [
          {
            isRevoked: false,
            keyLastFour: 'x9Lm',
            label: 'Test API Key',
            lastUsedAt: null,
            scopes: ['videos:read'],
          },
        ],
        status: 200,
      });

      await settingsPage.goToApiKeys();

      const row = settingsPage.modalPage.getByRole('row', {
        name: /Test API Key/,
      });
      await expect(row).toBeVisible();
      await expect(row.getByText('gf_••••x9Lm')).toBeVisible();
      await expect(row.getByText('Never', { exact: true })).toBeVisible();
      await expect(settingsPage.modalPage.getByText('No keys yet')).toHaveCount(
        0,
      );
    });

    test('opens a key as a page in place of the table, with Rotate and Revoke', async ({
      authenticatedPage,
    }) => {
      const settingsPage = new SettingsPage(authenticatedPage);
      await mockApiKeyList(authenticatedPage, {
        keys: [
          {
            isRevoked: false,
            keyLastFour: 'x9Lm',
            label: 'Test API Key',
            lastUsedAt: null,
            scopes: ['videos:read'],
          },
        ],
        status: 200,
      });

      await settingsPage.goToApiKeys();
      await settingsPage.modalPage
        .getByText('Test API Key', { exact: true })
        .click();

      const panel = authenticatedPage.getByTestId('api-key-panel');
      await expect(panel.getByTestId('api-key-tail')).toHaveText('gf_••••x9Lm');
      // A page of the Settings modal: the table steps aside and the
      // breadcrumb names the key; nothing opens on top of the modal.
      await expect(settingsPage.modalPage.getByRole('table')).toHaveCount(0);
      await expect(
        authenticatedPage
          .getByTestId('settings-modal-trail')
          .getByText('Test API Key'),
      ).toBeVisible();
      await expect(authenticatedPage.getByRole('dialog')).toHaveCount(1);
      await expect(
        panel.getByRole('radiogroup', { exact: true, name: 'Videos' }),
      ).toBeVisible();
      await expect(
        panel.getByRole('button', { exact: true, name: 'Rotate' }),
      ).toBeVisible();
      await expect(
        panel.getByRole('button', { exact: true, name: 'Revoke' }),
      ).toBeVisible();
    });

    test('shows a load error when the key list request fails', async ({
      authenticatedPage,
    }) => {
      const settingsPage = new SettingsPage(authenticatedPage);
      await mockApiKeyList(authenticatedPage, { status: 500 });

      await settingsPage.goToApiKeys();

      // The message comes after the last retry. Closed any earlier, the error
      // details would open again over the page.
      await expect(
        authenticatedPage.getByText('Failed to load API keys'),
      ).toBeAttached();
      const errorDetails = authenticatedPage.getByRole('dialog', {
        name: 'Request failed',
      });
      await errorDetails
        .getByRole('button', { exact: true, name: 'Close' })
        .click();
      await expect(errorDetails).toHaveCount(0);

      // Creating a key stays available after a failed load.
      await expect(settingsPage.generateApiKeyButton).toBeVisible();
    });

    test('creates a key in steps and shows it once', async ({
      authenticatedPage,
    }) => {
      const settingsPage = new SettingsPage(authenticatedPage);
      await mockApiKeyList(authenticatedPage, { keys: [], status: 200 });
      const createdBodies: Array<{ label?: string; scopes?: string[] }> = [];
      await authenticatedPage.route(API_KEYS_PATTERN, async (route: Route) => {
        if (route.request().method() !== 'POST') {
          await route.fallback();
          return;
        }
        createdBodies.push(route.request().postDataJSON());
        await route.fulfill({
          body: JSON.stringify({
            data: {
              attributes: {
                isRevoked: false,
                key: 'gf_test_e2e_created',
                label: 'MCP Server',
                lastUsedAt: null,
                scopes: [],
              },
              id: 'api-key-created',
              type: 'api-key',
            },
          }),
          contentType: 'application/json',
          status: 201,
        });
      });

      await settingsPage.goToApiKeys();
      await settingsPage.generateApiKeyButton.click();

      // Create key opens in place inside the Settings modal.
      const dialog = authenticatedPage.getByRole('region', {
        name: 'Create Genfeed key',
      });
      // Name, then Content with the presets, then Publishing, then Scope.
      await dialog.getByLabel('Key name').fill('MCP Server');
      await dialog.getByRole('button', { name: 'Continue' }).click();
      await dialog
        .getByRole('radiogroup', { name: 'Scope preset' })
        .getByRole('radio', { name: 'Read only' })
        .click();
      await dialog
        .getByRole('radiogroup', { exact: true, name: 'Videos' })
        .getByRole('radio', { name: 'None' })
        .click();
      await dialog
        .getByRole('radiogroup', { exact: true, name: 'Images' })
        .getByRole('radio', { name: 'Write' })
        .click();
      await expect(
        dialog
          .getByRole('radiogroup', { name: 'Brands and brand context' })
          .getByRole('radio'),
      ).toHaveText(['None', 'Read']);
      await dialog.getByRole('button', { name: 'Continue' }).click();
      await dialog.getByRole('button', { name: 'Continue' }).click();
      await dialog.getByRole('button', { name: 'Create key' }).click();

      await expect(authenticatedPage.getByTestId('api-key-secret')).toHaveText(
        'gf_test_e2e_created',
      );
      expect(createdBodies).toHaveLength(1);
      expect(createdBodies[0]?.label).toBe('MCP Server');
      expect(createdBodies[0]?.scopes).toEqual([
        'images:read',
        'images:create',
        'images:update',
        'images:delete',
        'prompts:read',
        'articles:read',
        'posts:read',
        'credentials:read',
        'brands:read',
        'analytics:read',
        'ads:read',
        'credits:read',
      ]);

      await authenticatedPage.getByRole('button', { name: 'Done' }).click();
      await expect(authenticatedPage.getByTestId('api-key-secret')).toHaveCount(
        0,
      );
    });

    test('is reachable from the Settings modal menu', async ({
      authenticatedPage,
    }) => {
      const settingsPage = new SettingsPage(authenticatedPage);
      await mockApiKeyList(authenticatedPage, { keys: [], status: 200 });

      await settingsPage.open(CONNECTORS_ROUTE);
      await authenticatedPage
        .getByTestId('settings-modal-menu')
        .getByRole('button', { exact: true, name: 'API keys' })
        .click();

      await expect(authenticatedPage).toHaveURL(
        /\?settings=organization%2Fapi-keys$/,
      );
      await expect(settingsPage.generateApiKeyButton).toBeVisible();
    });
  });

  test.describe('Models Page', () => {
    test('shows the model catalog and its empty state', async ({
      authenticatedPage,
    }) => {
      const settingsPage = new SettingsPage(authenticatedPage);

      await settingsPage.open(MODELS_ROUTE);

      // Model type and category are facets of the one Filters menu.
      await expect(filtersTrigger(authenticatedPage)).toBeVisible();
      await expect(settingsPage.canvas.getByRole('combobox')).toHaveCount(0);
      await expect(settingsPage.canvas.getByRole('tablist')).toHaveCount(0);
      await expect(
        settingsPage.canvas.getByRole('heading', {
          exact: true,
          name: 'No models found',
        }),
      ).toBeVisible();
    });

    test('filters the catalog to video models', async ({
      authenticatedPage,
    }) => {
      const settingsPage = new SettingsPage(authenticatedPage);

      await settingsPage.open(MODELS_ROUTE);
      const videoRequest = waitForModelsCategoryRequest(
        authenticatedPage,
        'video',
      );
      await chooseModelCategory(settingsPage, /^Video\b/);

      await expect(authenticatedPage).toHaveURL(/[?&]type=video(?:&|$)/);
      // The option is not just checked: the list asks the API for that group.
      await videoRequest;
      await expectModelCategoryChecked(settingsPage, /^Video\b/);
      await expect(
        settingsPage.canvas.getByRole('heading', {
          exact: true,
          name: 'No models found',
        }),
      ).toBeVisible();
    });

    test('opens the image model filter directly', async ({
      authenticatedPage,
    }) => {
      const settingsPage = new SettingsPage(authenticatedPage);

      const imageRequest = waitForModelsCategoryRequest(
        authenticatedPage,
        'image',
      );
      await settingsPage.open(`${MODELS_ROUTE}?type=images`);

      await expectModelCategoryChecked(settingsPage, /^Image\b/);
      await imageRequest;
    });

    test('should render on mobile viewport', async ({ authenticatedPage }) => {
      const settingsPage = new SettingsPage(authenticatedPage);
      await authenticatedPage.setViewportSize({ height: 667, width: 375 });

      await settingsPage.open(`${MODELS_ROUTE}?type=videos`);

      await expectModelCategoryChecked(settingsPage, /^Video\b/);
      // Phones keep the page controls in the shared page header.
      await expect(
        authenticatedPage
          .getByTestId('page-header')
          .getByRole('button', { name: /^Filters/ }),
      ).toBeVisible();
    });
  });

  test.describe('Elements / Scenes Page', () => {
    test('shows the scenes library empty state', async ({
      authenticatedPage,
    }) => {
      const settingsPage = new SettingsPage(authenticatedPage);

      await settingsPage.open(SCENES_ROUTE);

      // The page title is in the shared page header.
      await expect(
        authenticatedPage.getByTestId('page-header').getByRole('heading', {
          exact: true,
          level: 1,
          name: 'Scenes',
        }),
      ).toBeVisible();
      await expect(
        settingsPage.canvas.getByRole('heading', {
          exact: true,
          name: 'No scenes found',
        }),
      ).toBeVisible();
      await expect(settingsPage.canvas.getByText('0 scenes')).toBeVisible();
    });

    test('should render on mobile viewport', async ({ authenticatedPage }) => {
      const settingsPage = new SettingsPage(authenticatedPage);
      await authenticatedPage.setViewportSize({ height: 667, width: 375 });

      await settingsPage.open(SCENES_ROUTE);

      await expect(
        settingsPage.canvas.getByRole('heading', {
          exact: true,
          name: 'No scenes found',
        }),
      ).toBeVisible();
    });
  });

  test.describe('Brands Page', () => {
    test('lists the organization brands', async ({ authenticatedPage }) => {
      const settingsPage = new SettingsPage(authenticatedPage);
      const statsRequests: string[] = [];
      // GET /analytics/brands (`AnalyticsBrandStatsSerializer`): one read of
      // every brand's totals for the period, joined to the rows by id.
      // The row's id is the JSON:API resource id, so the list is answered here
      // with a known one for the stats below to join to.
      const brand = generateMockBrand();
      await authenticatedPage.route(BRANDS_LIST_PATTERN, async (route) => {
        if (route.request().method() !== 'GET') {
          await route.fallback();
          return;
        }
        await route.fulfill({
          body: JSON.stringify({
            data: [{ attributes: brand, id: brand.id, type: 'brands' }],
            meta: { page: 1, pageSize: 1, totalCount: 1 },
          }),
          contentType: 'application/json',
          status: 200,
        });
      });
      await authenticatedPage.route(BRAND_STATS_PATTERN, async (route) => {
        statsRequests.push(route.request().url());
        await route.fulfill({
          body: JSON.stringify({
            data: {
              attributes: {
                data: [
                  {
                    activePlatforms: ['instagram', 'tiktok'],
                    avgEngagementRate: 7.6,
                    growth: 0,
                    id: brand.id,
                    name: 'Brand 1',
                    organizationId: 'mock-org-id-e2e-test',
                    organizationName: 'Test Organization',
                    totalEngagement: 14250,
                    totalPosts: 26,
                    totalViews: 187500,
                  },
                ],
                pagination: { limit: 100, page: 1, total: 1, totalPages: 1 },
              },
              id: 'analytics-brands',
              type: 'analytics-brand-stats',
            },
          }),
          contentType: 'application/json',
          status: 200,
        });
      });

      await settingsPage.open(BRANDS_ROUTE);

      const brandRow = settingsPage.canvas
        .getByRole('row')
        .filter({ hasText: '@brand-1' });
      await expect(brandRow).toBeVisible();
      await expect(
        brandRow.getByRole('link', { name: 'Open Brand 1 settings' }),
      ).toBeVisible();
      // The slug sits under the brand name, in the same cell.
      await expect(
        brandRow
          .getByRole('cell')
          .filter({ hasText: 'Brand 1' })
          .filter({ hasText: '@brand-1' }),
      ).toBeVisible();
      // Performance columns replace Slug and Created.
      const headers = settingsPage.canvas.getByRole('columnheader');
      for (const name of [
        'Posts (30d)',
        'Views (30d)',
        'Engagement (30d)',
        'Eng. rate (30d)',
      ]) {
        await expect(headers.filter({ hasText: name })).toBeVisible();
      }
      await expect(headers.filter({ hasText: /^slug/i })).toHaveCount(0);
      await expect(headers.filter({ hasText: /^created/i })).toHaveCount(0);
      await expect(brandRow).toContainText('188K');
      await expect(brandRow).toContainText('7.60%');
      expect(statsRequests).toHaveLength(1);
      const stats = new URL(statsRequests[0] ?? '').searchParams;
      expect(stats.get('organizationId')).toBeTruthy();
      expect(stats.get('limit')).toBe('100');
      // The page's main action sits beside the page title.
      await expect(
        authenticatedPage.getByTestId('page-header').getByRole('button', {
          exact: true,
          name: 'Add Brand',
        }),
      ).toBeVisible();
    });

    test('shows the empty state when the organization has no brands', async ({
      authenticatedPage,
    }) => {
      const settingsPage = new SettingsPage(authenticatedPage);
      await authenticatedPage.route(BRANDS_LIST_PATTERN, async (route) => {
        if (route.request().method() !== 'GET') {
          await route.fallback();
          return;
        }
        await route.fulfill({
          body: JSON.stringify({ data: [], meta: { totalCount: 0 } }),
          contentType: 'application/json',
          status: 200,
        });
      });

      await settingsPage.open(BRANDS_ROUTE);

      await expect(settingsPage.canvas.getByText('0 brands')).toBeVisible();
      await expect(
        settingsPage.canvas.getByRole('row').filter({ hasText: '@brand-1' }),
      ).toHaveCount(0);
    });

    test('opens a brand settings page from the list', async ({
      authenticatedPage,
    }) => {
      const settingsPage = new SettingsPage(authenticatedPage);

      await settingsPage.open(BRANDS_ROUTE);
      await settingsPage.canvas
        .getByRole('link', { name: 'Open Brand 1 settings' })
        .click();

      await expect(authenticatedPage).toHaveURL(
        new RegExp(`${brandPath(APP_ROUTES.SETTINGS.PROFILE)}$`),
      );
      await expect(
        settingsPage.canvas.getByRole('textbox', { exact: true, name: 'Name' }),
      ).toHaveValue('Brand 1');
    });

    test('should render on mobile viewport', async ({ authenticatedPage }) => {
      const settingsPage = new SettingsPage(authenticatedPage);
      await authenticatedPage.setViewportSize({ height: 667, width: 375 });

      await settingsPage.open(BRANDS_ROUTE);

      await expect(
        authenticatedPage.getByTestId('page-header').getByRole('heading', {
          exact: true,
          level: 1,
          name: 'Brands',
        }),
      ).toBeVisible();
      await expect(
        settingsPage.canvas.getByRole('row').filter({ hasText: '@brand-1' }),
      ).toBeVisible();
    });
  });

  test.describe('Brand Settings Detail', () => {
    test('shows the brand voice settings', async ({ authenticatedPage }) => {
      const settingsPage = new SettingsPage(authenticatedPage);

      await settingsPage.open(brandPath('/settings/brand-kit#voice'));

      await expect(
        settingsPage.canvas.getByRole('heading', {
          exact: true,
          name: 'Brand voice',
        }),
      ).toBeVisible();
      await expect(
        settingsPage.canvas.getByRole('heading', {
          exact: true,
          name: 'Voice fields',
        }),
      ).toBeVisible();
    });

    test('shows the brand publishing defaults', async ({
      authenticatedPage,
    }) => {
      const settingsPage = new SettingsPage(authenticatedPage);

      await settingsPage.open(brandPath(APP_ROUTES.SETTINGS.PUBLISHING));

      // The title is the page header's, like every settings page.
      await expect(
        authenticatedPage.getByTestId('page-header').getByRole('heading', {
          exact: true,
          level: 1,
          name: 'Publishing defaults',
        }),
      ).toBeVisible();
      await expect(
        settingsPage.canvas.getByLabel('Recurring schedule'),
      ).toBeVisible();
      await expect(
        settingsPage.canvas.getByRole('button', { name: /^save/i }),
      ).toHaveCount(0);
    });

    test('shows posting sets and RSS sources as their own pages', async ({
      authenticatedPage,
    }) => {
      const settingsPage = new SettingsPage(authenticatedPage);

      await settingsPage.open(brandPath(APP_ROUTES.SETTINGS.POSTING_SETS));
      await expect(
        settingsPage.canvas
          .getByRole('table', { name: 'Posting sets' })
          .or(settingsPage.canvas.getByText('No posting sets yet')),
      ).toBeVisible();
      // Search and refresh sit in the page header bar, like the other list
      // pages, so they are looked up on the whole page.
      await expect(
        authenticatedPage.getByRole('textbox', { name: 'Search sets' }),
      ).toBeVisible();
      await expect(
        authenticatedPage.getByRole('button', { name: 'Refresh' }),
      ).toBeVisible();

      await settingsPage.open(brandPath(APP_ROUTES.SETTINGS.RSS_SOURCES));
      await expect(
        authenticatedPage.getByRole('button', { name: 'Add Source' }).first(),
      ).toBeVisible();
      await expect(
        authenticatedPage.getByRole('textbox', { name: 'Search sources' }),
      ).toBeVisible();
      await expect(
        authenticatedPage.getByRole('button', { name: 'Refresh' }),
      ).toBeVisible();
    });

    test('shows the brand agent defaults', async ({ authenticatedPage }) => {
      const settingsPage = new SettingsPage(authenticatedPage);

      await settingsPage.open(brandPath(APP_ROUTES.SETTINGS.AGENT));

      await expect(
        settingsPage.canvas.getByRole('heading', {
          exact: true,
          name: 'Agent defaults',
        }),
      ).toBeVisible();
      await expect(
        settingsPage.canvas.getByRole('heading', {
          exact: true,
          name: 'Brand identity',
        }),
      ).toBeVisible();
    });
  });
});

test.describe('Organization Settings', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
  });

  test('shows organization general settings', async ({ authenticatedPage }) => {
    const settingsPage = new SettingsPage(authenticatedPage);

    await settingsPage.open(GENERAL_ROUTE);

    await expect(
      settingsPage.canvas.getByRole('heading', {
        exact: true,
        name: 'Organization',
      }),
    ).toBeVisible();
    await expect(
      settingsPage.canvas.getByText('@test-org', { exact: true }),
    ).toBeVisible();
    // Identity defaults share the page with profile and language.
    await expect(settingsPage.orgIdentityCard).toBeVisible();
  });

  test('shows organization agent policy settings', async ({
    authenticatedPage,
  }) => {
    const settingsPage = new SettingsPage(authenticatedPage);

    // Agent policy lives at /settings/agents ((organization)/agents/page.tsx).
    await settingsPage.open(AGENTS_ROUTE);

    await expect(
      settingsPage.canvas.getByRole('heading', {
        exact: true,
        name: 'Autonomous Agent Policy',
      }),
    ).toBeVisible();
    await expect(
      settingsPage.canvas.getByRole('heading', {
        exact: true,
        name: 'Credit Governance',
      }),
    ).toBeVisible();
  });
});

test.describe('Settings Connections — Unauthenticated Access', () => {
  for (const route of [API_KEYS_ROUTE, BRANDS_ROUTE, MODELS_ROUTE]) {
    test(`redirects ${route} to login`, async ({ unauthenticatedPage }) => {
      await assertRouteRenders(unauthenticatedPage, route, {
        allowRedirectToLogin: true,
      });

      await expect(unauthenticatedPage).toHaveURL(/\/login\?callbackUrl=/);
    });
  }
});
