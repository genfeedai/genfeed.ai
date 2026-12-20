import { expect, type Page } from '@playwright/test';
import { buildProtectedAppBootstrapPayload } from './api-interceptor';

/**
 * Sign in as someone who turned on "Choose models myself" in their settings.
 * Without it the prompt bar shows no Model, Output, Look, Brand or Presets.
 */
export async function turnOnModelPicker(page: Page): Promise<void> {
  await page.route('**/v1/auth/bootstrap**', (route) =>
    route.fulfill({
      json: buildProtectedAppBootstrapPayload({ isChoosingModels: true }),
    }),
  );
}

/**
 * The Model chip asks for a result, not a model. An exact model sits under the
 * closed "Use a specific model" line, which starts open when one is in use. A
 * type without results, like image editing, lists its models straight away.
 */
export async function pickSpecificModel(
  page: Page,
  modelLabel: string,
): Promise<void> {
  await page
    .getByTestId('generation-setup-section-chips')
    .getByRole('button', { name: 'Configure Model', exact: true })
    .click();
  const dialog = page.getByRole('dialog', {
    name: /^(What kind of |Choose a model)/,
  });
  const specificModel = dialog.getByRole('button', {
    name: /^(Use a specific model|Specific model: )/,
  });
  await expect(
    dialog.getByRole('button', { name: 'Done', exact: true }),
  ).toBeVisible();
  if (
    (await specificModel.isVisible()) &&
    (await specificModel.getAttribute('aria-expanded')) !== 'true'
  ) {
    await specificModel.click();
  }
  await dialog
    .getByRole('option')
    .filter({ has: page.getByText(modelLabel, { exact: true }) })
    .click();
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

/**
 * Studio prices Auto or unpriced choices with the server quote before a paid
 * submit (`POST /v1/router/estimate-generation-credits`, a raw body without a
 * JSON:API wrapper). Specs that submit a generation answer that quote here so
 * the submit goes ahead instead of a "price could not be confirmed" notice.
 */
export async function mockGenerationQuote(
  page: Page,
  {
    credits = 8,
    routedModelKey,
  }: { credits?: number; routedModelKey?: string } = {},
): Promise<void> {
  await page.route(
    '**/v1/router/estimate-generation-credits',
    async (route) => {
      const body = route.request().postDataJSON() as {
        modelKey?: string;
      } | null;
      const modelKey = body?.modelKey ?? routedModelKey;
      await route.fulfill({
        json: {
          credits,
          isAvailable: true,
          ...(modelKey ? { modelKey } : {}),
        },
      });
    },
  );
}
