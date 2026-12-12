import { brandPath } from '@e2e/utils/app-chrome';
import {
  APP_ROUTES,
  DEFAULT_PLATFORM_FLAGS,
} from '@genfeedai/contracts/constants';
import { SEASONAL_PRESET_DATA } from '@genfeedai/contracts/constants/preset-catalog.generated';
import {
  STUDIO_SYSTEM_PRESETS,
  studioSystemPresetId,
} from '@genfeedai/contracts/constants/studio-system-presets.constant';
import type { Page } from '@playwright/test';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { expectNoErrorOverlay } from '../../utils/route-assertions';

const BANNER = STUDIO_SYSTEM_PRESETS.find(
  (preset) => preset.key === 'studio-banner',
);

// Built-in presets only exist as live platform rows, which the reference data
// sync seeds in a real stack.
async function mockPresets(page: Page): Promise<void> {
  await page.route('**/v1/presets**', (route) =>
    route.fulfill({
      json: {
        data: STUDIO_SYSTEM_PRESETS.map((preset) => ({
          attributes: {
            brandId: null,
            category: preset.type,
            description: preset.description,
            isActive: true,
            isDeleted: false,
            label: preset.label,
            organizationId: null,
            prompt: preset.prompt,
          },
          id: studioSystemPresetId(preset.key),
          type: 'presets',
        })),
        meta: {
          page: 1,
          pageSize: 100,
          totalCount: STUDIO_SYSTEM_PRESETS.length,
        },
      },
    }),
  );
  await page.route('**/v1/studio-generate-drafts/current**', (route) =>
    route.fulfill({ json: { data: null } }),
  );
}

async function openPlaygroundAdvanced(page: Page) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  await mockPresets(page);
  await page.goto(brandPath(APP_ROUTES.STUDIO.PLAYGROUND), {
    waitUntil: 'domcontentloaded',
  });
  const editor = page
    .getByTestId('studio-playground-prompt')
    .getByRole('textbox');
  await expect(editor).toBeVisible();
  // Keyboard activation avoids a resting pointer opening a hover menu.
  const auto = page.getByRole('button', {
    exact: true,
    name: 'Setup mode: Auto',
  });
  await auto.focus();
  await auto.press('Enter');
  const presetsChip = page.getByRole('button', {
    exact: true,
    name: 'Configure Presets',
  });
  await expect(presetsChip).toBeVisible();
  return { editor, presetsChip };
}

test.describe('Playground Presets menu and prompt gallery', () => {
  test('opens the prompt gallery from the Presets menu, shows a prompt to copy, and uses it', async ({
    authenticatedPage: page,
  }) => {
    test.setTimeout(90_000);
    const { editor, presetsChip } = await openPlaygroundAdvanced(page);
    expect(BANNER).toBeDefined();

    await presetsChip.press('Enter');
    const menu = page.getByRole('menu', { name: 'Configure Presets' });
    await expect(menu).toBeVisible();
    await expect(
      menu.getByRole('menuitem', { name: 'Apply preset Banner' }),
    ).toBeVisible();
    await menu.getByRole('button', { name: 'Prompt gallery' }).click();

    const gallery = page.getByRole('dialog', { name: 'Prompt gallery' });
    await expect(gallery).toBeVisible();
    await gallery
      .getByTestId('prompt-gallery-tile')
      .filter({ hasText: 'Banner' })
      .first()
      .click();

    // The prompt itself, as written, beside its outputs.
    const detail = gallery.getByTestId('prompt-gallery-detail');
    await expect(detail.getByTestId('prompt-gallery-text')).toContainText(
      BANNER?.prompt ?? '',
    );
    await expect(
      detail.getByRole('button', { name: 'Copy prompt' }),
    ).toBeVisible();

    await detail.getByRole('button', { name: 'Use in prompt bar' }).click();
    await expect(gallery).toBeHidden();
    await expect(editor).toContainText(BANNER?.prompt ?? '');
    await expectNoErrorOverlay(page);
  });

  test('applies a preset from the menu and fills the empty prompt', async ({
    authenticatedPage: page,
  }) => {
    test.setTimeout(90_000);
    const { editor, presetsChip } = await openPlaygroundAdvanced(page);

    await presetsChip.press('Enter');
    await page.getByRole('menuitem', { name: 'Apply preset Banner' }).click();

    await expect(editor).toContainText(BANNER?.prompt ?? '');
    await expect(presetsChip).toHaveAttribute('title', /Banner/);
    await expect(page.getByRole('menu')).toHaveCount(0);
  });

  test('has no Prompts page in the Library', async ({
    authenticatedPage: page,
  }) => {
    await page.goto(brandPath(APP_ROUTES.LIBRARY.OVERVIEW), {
      waitUntil: 'domcontentloaded',
    });
    await expect(
      page.getByRole('link', { exact: true, name: 'References' }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { exact: true, name: 'Prompts' }),
    ).toHaveCount(0);
  });
});

test('admin-enabled Christmas collection stays separate from everyday presets and can be disabled', async ({
  authenticatedPage: page,
}, testInfo) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  await mockPresets(page);
  let isEnabled = true;
  await page.route('**/v1/public/platform-flags**', (route) =>
    route.fulfill({
      json: {
        ...DEFAULT_PLATFORM_FLAGS,
        seasonal_christmas: isEnabled,
      },
    }),
  );
  await page.goto(
    brandPath(
      `${APP_ROUTES.STUDIO.PLAYGROUND}?prompt=Seasonal&type=image-edit`,
    ),
    { waitUntil: 'domcontentloaded' },
  );
  const editor = page
    .getByTestId('studio-playground-prompt')
    .getByRole('textbox');
  await expect(editor).toContainText('Seasonal');
  const auto = page.getByRole('button', {
    exact: true,
    name: 'Setup mode: Auto',
  });
  await auto.focus();
  await auto.press('Enter');
  const presetsChip = page.getByRole('button', {
    exact: true,
    name: 'Configure Presets',
  });
  // A preset only fills an empty prompt, so clear the URL's prompt once the
  // setup mode has settled, not before it.
  await editor.click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Backspace');
  await expect(editor).toHaveText('');
  await presetsChip.press('Enter');
  const everyday = page.getByRole('menu', { name: 'Configure Presets' });
  await expect(
    everyday.getByRole('menuitem', { name: 'Apply preset Christmas card' }),
  ).toHaveCount(0);
  const christmas = page.getByRole('menuitem', {
    exact: true,
    name: 'Christmas',
  });
  await christmas.focus();
  await christmas.press('ArrowRight');
  const choice = page.getByRole('menuitem', {
    name: 'Apply preset Christmas card',
  });
  await expect(choice).toBeVisible();
  const screenshot = testInfo.outputPath('seasonal-christmas-collection.png');
  await page.screenshot({ path: screenshot });
  await testInfo.attach('Seasonal Christmas collection', {
    path: screenshot,
    contentType: 'image/png',
  });
  await choice.click();
  await expect(editor).toContainText(SEASONAL_PRESET_DATA[0].prompt);
  isEnabled = false;
  await page.evaluate(() =>
    window.dispatchEvent(new Event('genfeed:platform-flags-changed')),
  );
  await presetsChip.press('Enter');
  await expect(
    page.getByRole('menuitem', { exact: true, name: 'Christmas' }),
  ).toHaveCount(0);
  await expectNoErrorOverlay(page);
});
