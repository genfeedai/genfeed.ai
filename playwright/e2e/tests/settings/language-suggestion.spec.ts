import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { ISetting } from '@genfeedai/contracts/interfaces';
import type { Page, Route } from '@playwright/test';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { brandPath } from '../../utils/app-chrome';

/**
 * E2E Tests for the one-time browser-language suggestion
 *
 * A signed-in reader whose browser prefers French, German or Spanish, and who
 * has never picked a language, is offered the app in that language once. The
 * notice is written in the language it offers. All API calls are mocked.
 */
const HOME = brandPath(APP_ROUTES.WORKSPACE.OVERVIEW);
const ME_SETTINGS_PATTERN = '**/api.genfeed.ai/v1/users/me/settings*';

async function mockMeSettingsPatch(page: Page): Promise<Partial<ISetting>[]> {
  const patches: Partial<ISetting>[] = [];

  await page.route(ME_SETTINGS_PATTERN, async (route: Route) => {
    if (route.request().method() !== 'PATCH') {
      await route.fallback();
      return;
    }

    const body = route.request().postDataJSON() as {
      data?: { attributes?: Partial<ISetting> };
    };
    const attributes = body.data?.attributes ?? {};
    patches.push(attributes);

    await route.fulfill({
      body: JSON.stringify({
        data: { attributes, id: 'setting-1', type: 'setting' },
      }),
      contentType: 'application/json',
      status: 200,
    });
  });

  return patches;
}

test.describe('Browser language suggestion', () => {
  test.describe('with a French browser', () => {
    test.use({ locale: 'fr-FR' });

    test.beforeEach(async ({ authenticatedPage }) => {
      await mockActiveSubscription(authenticatedPage, {
        credits: 1000,
        plan: 'pro',
      });
    });

    test('offers French, and saves it when accepted', async ({
      authenticatedPage,
    }) => {
      const patches = await mockMeSettingsPatch(authenticatedPage);

      await authenticatedPage.goto(HOME);

      await expect(
        authenticatedPage.getByText('Genfeed est disponible en français'),
      ).toBeVisible();

      await authenticatedPage
        .getByRole('button', { name: 'Passer en français' })
        .click();

      await expect.poll(() => patches).toEqual([{ locale: 'fr' }]);
      await expect(
        authenticatedPage.getByText('Genfeed est disponible en français'),
      ).toHaveCount(0);
    });

    test('does not come back after "not now"', async ({
      authenticatedPage,
    }) => {
      const patches = await mockMeSettingsPatch(authenticatedPage);

      await authenticatedPage.goto(HOME);
      await authenticatedPage
        .getByRole('button', { name: 'Pas maintenant' })
        .click();
      await expect(
        authenticatedPage.getByText('Genfeed est disponible en français'),
      ).toHaveCount(0);

      await authenticatedPage.reload();

      await expect(authenticatedPage.getByTestId('app-sidebar')).toBeVisible();
      await expect(
        authenticatedPage.getByText('Genfeed est disponible en français'),
      ).toHaveCount(0);
      expect(patches).toEqual([]);
    });
  });

  test.describe('with an English browser', () => {
    test.use({ locale: 'en-US' });

    test('offers nothing', async ({ authenticatedPage }) => {
      await mockActiveSubscription(authenticatedPage, {
        credits: 1000,
        plan: 'pro',
      });

      await authenticatedPage.goto(HOME);

      await expect(authenticatedPage.getByTestId('app-sidebar')).toBeVisible();
      await expect(
        authenticatedPage.getByText(/Genfeed (est disponible|gibt es|también)/),
      ).toHaveCount(0);
    });
  });
});
