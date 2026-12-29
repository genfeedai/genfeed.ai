import { brandPath } from '@e2e/utils/app-chrome';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Locator, Page } from '@playwright/test';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { turnOnModelPicker } from '../../utils/generation-setup';
import { expectNoErrorOverlay } from '../../utils/route-assertions';

// The setup lives in the prompt bar: a Type chip and, for people who choose
// models themselves, a row of chips (Model, Output, Look, Brand, Presets) that
// fold into a More setup menu when the bar is narrow. There is no popover, so
// these specs check that the bar and the menus it opens stay reachable.
function typeChip(page: Page): Locator {
  return page.getByRole('button', { name: /^Generation type: /, exact: false });
}

// Model is the first chip on a wide bar and the first entry of More setup on a
// narrow one; either way something must reach it.
function modelEntry(chips: Locator): Locator {
  return chips
    .getByRole('button', { name: 'Configure Model', exact: true })
    .or(chips.getByRole('button', { name: 'More setup', exact: true }));
}

async function openSetup(page: Page): Promise<Locator> {
  const chips = page.getByTestId('generation-setup-section-chips');
  await expect(modelEntry(chips)).toBeVisible();
  return chips;
}

async function openOutputMenu(page: Page, chips: Locator): Promise<void> {
  const outputChip = chips.getByRole('button', {
    name: 'Configure Output',
    exact: true,
  });
  if (await outputChip.isVisible()) {
    await outputChip.press('Enter');
    return;
  }
  await chips
    .getByRole('button', { name: 'More setup', exact: true })
    .press('Enter');
  await page.getByRole('menuitem', { name: /Output/ }).press('ArrowRight');
}

async function expectNoHorizontalPageScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const viewport of [
  { height: 844, width: 360 },
  { height: 844, width: 390 },
  { height: 1024, width: 768 },
  { height: 900, width: 1440 },
]) {
  for (const theme of ['light', 'dark', 'system'] as const) {
    test(`generation setup stays within the ${viewport.width}px viewport in ${theme}`, async ({
      authenticatedPage: page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({
        colorScheme: theme === 'light' ? 'light' : 'dark',
        reducedMotion: 'reduce',
      });
      await page.addInitScript(
        (selection) => localStorage.setItem('theme', selection),
        theme,
      );
      await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
      await turnOnModelPicker(page);
      await page.goto(brandPath(APP_ROUTES.STUDIO.PLAYGROUND), {
        waitUntil: 'domcontentloaded',
      });

      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.locator('html')).toHaveAttribute(
        'data-theme',
        theme === 'light' ? 'light' : 'dark',
      );
      await expect(typeChip(page)).toBeVisible();
      const chips = await openSetup(page);
      await expectNoHorizontalPageScroll(page);

      // The Output menu opens inside the viewport.
      await openOutputMenu(page, chips);
      const menu = page.getByRole('menu').last();
      await expect(menu).toBeVisible();
      await expect
        .poll(async () => {
          const bounds = await menu.boundingBox();
          return (
            bounds !== null &&
            bounds.x >= 0 &&
            bounds.x + bounds.width <= viewport.width
          );
        })
        .toBe(true);
      await page.screenshot({
        path: testInfo.outputPath('generation-setup-in-viewport.png'),
      });

      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expectNoErrorOverlay(page);
    });
  }
}

// Browser zoom at 200% halves the CSS viewport and doubles rendered pixels.
// Keep this emulation explicit; screenshot dimensions retain the device width.
test.describe('200% browser zoom layout', () => {
  test.use({ deviceScaleFactor: 2 });
  for (const width of [360, 390, 768, 1440]) {
    test(`generation setup remains reachable at ${width}px physical width`, async ({
      authenticatedPage: page,
    }, testInfo) => {
      await page.setViewportSize({ width: width / 2, height: 600 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
      await turnOnModelPicker(page);
      await page.goto(brandPath(APP_ROUTES.STUDIO.PLAYGROUND), {
        waitUntil: 'domcontentloaded',
      });
      await expect(typeChip(page)).toBeInViewport();
      const chips = await openSetup(page);
      await expectNoHorizontalPageScroll(page);
      // Nothing in the bar scrolls: when the tools run out of room the chips
      // fold into More setup and then wrap, so the way to Model has to be
      // fully on screen, not just a sliver of it.
      await expect(modelEntry(chips)).toBeInViewport({ ratio: 1 });
      await page.screenshot({
        path: testInfo.outputPath('generation-setup-200-percent.png'),
      });
    });
  }
});
