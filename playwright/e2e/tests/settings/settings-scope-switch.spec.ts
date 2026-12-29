import {
  APP_ROUTES,
  getSettingsLandingPath,
} from '@genfeedai/contracts/constants';
import type { Page } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import {
  buildProtectedAppBootstrapPayload,
  generateMockBrand,
} from '../../utils/api-interceptor';
import { brandPath, orgPath } from '../../utils/app-chrome';
import { waitRealTime } from '../../utils/real-time';

/**
 * The dropdown at the top of the Settings window, for organizations and for
 * brands: choosing one moves the app there and keeps the window on its page.
 */
const SWITCH_LATENCY_MS = 600;
const FIRST_ORG = {
  brand: { id: 'brand-1', label: 'Brand 1' },
  id: 'mock-org-id-e2e-test',
  isOwner: true,
  label: 'Test Organization',
  slug: 'test-org',
};
const SECOND_ORG = {
  brand: { id: 'brand-2', label: 'Brand 2' },
  id: 'mock-org-id-second',
  isOwner: false,
  label: 'Second Studio',
  slug: 'second-studio',
};

async function mockTwoOrganizations(
  page: Page,
  { failsToSwitch = false } = {},
): Promise<void> {
  // The app asks which organization is active before it shows the new one.
  let activeId = FIRST_ORG.id;
  await page.route('**/v1/organizations**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'GET' && url.searchParams.get('mine') === 'true') {
      await route.fulfill({
        json: [FIRST_ORG, SECOND_ORG].map((organization) => ({
          ...organization,
          isActive: organization.id === activeId,
        })),
      });
      return;
    }
    if (request.method() === 'PATCH' && url.pathname.endsWith('/activate')) {
      const isSecond = url.pathname.includes(SECOND_ORG.id);
      if (isSecond) await waitRealTime(SWITCH_LATENCY_MS);
      const target = isSecond ? SECOND_ORG : FIRST_ORG;
      if (!(isSecond && failsToSwitch)) activeId = target.id;
      await route.fulfill(
        isSecond && failsToSwitch
          ? {
              json: { errors: [{ detail: 'rejected', status: '403' }] },
              status: 403,
            }
          : {
              json: {
                brand: target.brand,
                organization: { id: target.id, label: target.label },
              },
            },
      );
      return;
    }
    await route.fallback();
  });
}

async function mockTwoBrands(page: Page): Promise<void> {
  const payload = buildProtectedAppBootstrapPayload();
  const brands = [
    payload.brands[0],
    generateMockBrand({
      id: 'brand-2',
      label: 'Brand 2',
      name: 'Brand 2',
      slug: 'brand-2',
    }),
  ];
  await page.route(
    /\/v1\/auth\/bootstrap(?:\/overview)?(?:\?.*)?$/,
    async (route) => {
      await route.fulfill({ json: { ...payload, brands } });
    },
  );
  await page.route('**/v1/users/me/brands', async (route) => {
    await route.fulfill({
      json: {
        data: brands.map((brand) => ({
          attributes: brand,
          id: brand.id,
          type: 'brand',
        })),
      },
    });
  });
}

const settingsUrl = (path: string, page: string) =>
  new RegExp(`/${path}/.*settings=${encodeURIComponent(page)}(?:&|$)`);

test.describe('Settings scope dropdown', () => {
  test('moves to another organization and stays on the same page', async ({
    authenticatedPage: page,
  }) => {
    await mockTwoOrganizations(page);
    await page.goto(orgPath(getSettingsLandingPath('organization/members')), {
      waitUntil: 'domcontentloaded',
    });
    const switcher = page.getByTestId('settings-scope-switcher');
    await expect(switcher).toContainText('Test Organization');

    await switcher.click();
    await page.getByRole('option', { name: 'Second Studio' }).click();

    await expect(switcher).toContainText('Second Studio');
    await expect(switcher).toBeDisabled();
    await expect(page).toHaveURL(
      settingsUrl('second-studio', 'organization/members'),
    );
    await expect(switcher).toBeEnabled();
    await expect(page.getByTestId('settings-modal')).toBeVisible();
  });

  test('stays where it was when the switch is refused', async ({
    authenticatedPage: page,
  }) => {
    await mockTwoOrganizations(page, { failsToSwitch: true });
    await page.goto(orgPath(getSettingsLandingPath('organization/members')), {
      waitUntil: 'domcontentloaded',
    });
    const switcher = page.getByTestId('settings-scope-switcher');
    await switcher.click();
    await page.getByRole('option', { name: 'Second Studio' }).click();

    await expect(switcher).toContainText('Second Studio');
    await expect(switcher).toContainText('Test Organization');
    await expect(switcher).toBeEnabled();
    await expect(page).toHaveURL(
      settingsUrl('test-org', 'organization/members'),
    );
  });

  test('moves to another brand on a phone and stays on the same page', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 844, width: 390 });
    await mockTwoBrands(page);
    await page.goto(brandPath(APP_ROUTES.SETTINGS.CONTENT_RULES), {
      waitUntil: 'domcontentloaded',
    });
    const switcher = page.getByTestId('settings-scope-switcher');
    await expect(switcher).toContainText('Brand 1');

    await switcher.click();
    await expect(page.getByRole('option', { name: /^All/ })).toHaveCount(0);
    await page.getByRole('option', { name: 'Brand 2' }).click();

    await expect(page).toHaveURL(
      settingsUrl('test-org/brand-2', 'brand/content-rules'),
    );
    await expect(switcher).toContainText('Brand 2');
    await expect(switcher).toBeEnabled();
  });

  test('asks before unsaved edits are lost', async ({
    authenticatedPage: page,
  }) => {
    await mockTwoBrands(page);
    await page.goto(brandPath(APP_ROUTES.SETTINGS.CONTENT_RULES), {
      waitUntil: 'domcontentloaded',
    });
    const switcher = page.getByTestId('settings-scope-switcher');
    const label = page.getByLabel('Label', { exact: true });
    await expect(label).toHaveValue(/Content rules/);

    // Opening the page alone is no edit.
    await switcher.click();
    await page.keyboard.press('Escape');
    await label.fill('House rules');
    await switcher.click();
    await page.getByRole('option', { name: 'Brand 2' }).click();

    // The question takes the page's place: never a second modal.
    const question = page.getByRole('region', {
      name: 'Leave without saving?',
    });
    await expect(question).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await question.getByRole('button', { name: 'Keep editing' }).click();
    await expect(label).toHaveValue('House rules');
    await expect(page).toHaveURL(/\/test-org\/brand-1\//);

    await switcher.click();
    await page.getByRole('option', { name: 'Brand 2' }).click();
    await question
      .getByRole('button', { name: 'Leave without saving' })
      .click();
    await expect(page).toHaveURL(/\/test-org\/brand-2\//);
    await expect(label).not.toHaveValue('House rules');
  });
});
