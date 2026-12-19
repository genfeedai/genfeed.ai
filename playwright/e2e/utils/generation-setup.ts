import { expect, type Page } from '@playwright/test';

/**
 * Pick a model in Advanced mode. Auto delegates routing, so an explicit model
 * needs Advanced. The Auto/Advanced mode is one button at the start of the
 * prompt bar that names the current mode and switches to the other; Model,
 * Output, Look, Brand and Presets are chips (`GenerationSetupSectionChips`),
 * each opening only its own section.
 */
export async function selectAdvancedModel(
  page: Page,
  modelLabel: string,
): Promise<void> {
  const mode = page.getByRole('button', { name: /^Setup mode: / });
  await expect(mode).toBeVisible();
  if ((await mode.getAttribute('aria-label')) === 'Setup mode: Auto') {
    await mode.click();
  }

  await pickSpecificModel(page, modelLabel);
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
