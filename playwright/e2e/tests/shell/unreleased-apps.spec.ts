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
import { brandPath, openMainMenu, orgPath } from '../../utils/app-chrome';
import { expectNoErrorOverlay } from '../../utils/route-assertions';

/**
 * Storyboard is a release item (#9902): a cloud organization without release
 * preview or a release for it does not see it in the rail, on the Apps page or
 * on its route. The Agent app is on every organization's rail. Playground is an
 * installed secondary app in More, behind its own module switch.
 * The default e2e organization has release preview enabled.
 */

const RELEASE_ITEM_IDS = ['storyboard'];

const json = (route: Route, payload: unknown) =>
  route.fulfill({
    body: JSON.stringify(payload),
    contentType: 'application/json',
    status: 200,
  });

/** Serves organization settings on a cloud organization with no release preview. */
async function useCloudOrganization(
  page: Page,
  releasedItemIds: string[],
): Promise<void> {
  const settings = generateMockOrganizationSettings({
    isReleasePreviewEnabled: false,
    moduleOverrides: { playground: true, storyboard: true },
    releasedItemIds,
  });
  const bootstrap = buildProtectedAppBootstrapPayload();
  await page.route(`${playwrightApiEndpoint}/auth/bootstrap**`, (route) =>
    json(route, { ...bootstrap, settings }),
  );
  await page.route(
    `${playwrightApiEndpoint}/organizations/*/settings**`,
    (route) =>
      json(route, {
        data: {
          attributes: settings,
          id: settings.id,
          type: 'organization-settings',
        },
      }),
  );
}

test.describe('Unreleased Storyboard', () => {
  test.setTimeout(90_000);

  test.beforeEach(async ({ authenticatedPage: page }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await mockLibraryData(page);
  });

  test('hides Storyboard from the sidebar and the Apps page, and keeps Agent and Playground', async ({
    authenticatedPage: page,
  }) => {
    await useCloudOrganization(page, []);
    await page.goto(orgPath('/apps'), { waitUntil: 'domcontentloaded' });

    await expect(
      page.getByTestId('agent-threads-panel-assistant'),
    ).toBeVisible();
    await expect(page.getByTestId('app-sidebar-page-library')).toBeVisible();
    await expect(page.getByTestId('app-sidebar-page-storyboard')).toHaveCount(
      0,
    );
    await expect(
      page.getByRole('button', { name: 'Select Storyboard', exact: true }),
    ).toHaveCount(0);
    await page.getByTestId('app-sidebar-more').click();
    await expect(
      page.getByTestId('app-sidebar-more-item-storyboard'),
    ).toHaveCount(0);
    await expect(
      page.getByTestId('app-sidebar-more-item-playground'),
    ).toBeVisible();
  });

  test('shows the hidden state on the Storyboard route', async ({
    authenticatedPage: page,
  }) => {
    await useCloudOrganization(page, []);
    await page.goto(brandPath('/storyboard'), {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      page
        .getByRole('status')
        .filter({ hasText: 'Storyboard is not released yet' }),
    ).toBeVisible();
    await expectNoErrorOverlay(page);
  });

  test('opens the Agent app from the agent sidebar', async ({
    authenticatedPage: page,
  }) => {
    await useCloudOrganization(page, []);
    await page.goto(brandPath('/library/assets?type=image'), {
      waitUntil: 'domcontentloaded',
    });
    const toggle = page.getByTestId('topbar-agent-dock-toggle');
    await expect(toggle).toBeEnabled();

    await toggle.click();

    await expect(page.getByRole('region', { name: 'Agent' })).toBeVisible();
    await expect(page.getByTestId('workspace-panel-new-thread')).toBeVisible();
    await page.getByTestId('workspace-panel-full-page').click();

    await expect(page).toHaveURL((url) =>
      url.pathname.startsWith(brandPath('/agent')),
    );
    await expect(page.getByText('is not released yet')).toHaveCount(0);
    await expectNoErrorOverlay(page);
  });

  test('shows Storyboard once it is released to the organization', async ({
    authenticatedPage: page,
  }) => {
    await useCloudOrganization(page, RELEASE_ITEM_IDS);
    await page.goto(brandPath('/library/assets?type=image'), {
      waitUntil: 'domcontentloaded',
    });

    await openMainMenu(page);
    await page.getByTestId('app-sidebar-more').click();
    await expect(
      page.getByTestId('app-sidebar-more-item-storyboard'),
    ).toHaveAttribute('href', brandPath('/storyboard'));
    const playground = page.getByTestId('app-sidebar-more-item-playground');
    await expect(playground).toBeVisible();
    await expect(playground).toHaveAttribute('href', brandPath('/playground'));
    await playground.click();
    await expect(page).toHaveURL(
      (url) => url.pathname === brandPath('/playground'),
    );
    await expect(page.getByText('Playground is not released yet')).toHaveCount(
      0,
    );
    await expectNoErrorOverlay(page);
  });
});
