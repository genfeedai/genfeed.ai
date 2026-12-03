import { brandPath } from '@e2e/utils/app-chrome';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page } from '@playwright/test';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { expectNoErrorOverlay } from '../../utils/route-assertions';

// The Look menu lists Camera in Angle and Shot size sections, its nested lists
// open upward so they never run past the prompt bar, and a pick shows as a
// removable chip above the prompt so the person sees what rides with it.

interface Element {
  description: string;
  isPlatformDefault: boolean;
  key: string;
  label: string;
}

function element(key: string, label: string, description: string): Element {
  return { description, isPlatformDefault: true, key, label };
}

function collection(type: string, items: Element[]) {
  return {
    data: items.map((item, index) => ({
      attributes: item,
      id: `${type}-${index}`,
      type,
    })),
    meta: { page: 1, pageSize: items.length, totalCount: items.length },
  };
}

async function mockLookElements(page: Page): Promise<void> {
  const empty = (type: string) => collection(type, []);
  await page.route(/\/elements(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    await route.fulfill({
      json: {
        data: {
          blacklists: empty('element-blacklists'),
          cameraMovements: empty('element-camera-movements'),
          cameras: collection('element-cameras', [
            element('eye-level', 'Eye Level', 'Neutral framing.'),
            element('low-angle', 'Low Angle', 'Shot from below.'),
            element('medium-shot', 'Medium Shot', 'Waist up.'),
            element('close-up', 'Close-up', 'Fills the frame.'),
            element('macro', 'Macro', 'Tiny detail.'),
          ]),
          lenses: empty('element-lenses'),
          lightings: empty('element-lightings'),
          moods: empty('element-moods'),
          scenes: empty('element-scenes'),
          sounds: empty('element-sounds'),
          styles: collection('element-styles', [
            element('photoreal', 'Photoreal', 'Lifelike photography.'),
            element('surrealism', 'Surrealism', 'Dreamlike and uncanny.'),
          ]),
        },
      },
    });
  });
}

test('Camera is sectioned, opens upward, and a pick shows as a removable chip', async ({
  authenticatedPage: page,
}) => {
  await page.setViewportSize({ height: 900, width: 1440 });
  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  await mockLookElements(page);
  await page.goto(brandPath(APP_ROUTES.STUDIO.PLAYGROUND), {
    waitUntil: 'domcontentloaded',
  });

  // Keyboard activation avoids a resting pointer opening a hover menu.
  const auto = page.getByRole('button', {
    exact: true,
    name: 'Setup mode: Auto',
  });
  await auto.focus();
  await auto.press('Enter');
  const chips = page.getByTestId('generation-setup-section-chips');
  await chips.getByRole('button', { name: 'Configure Look' }).press('Enter');

  const cameraRow = page.getByRole('menuitem', { name: /^Camera/ });
  await cameraRow.press('ArrowRight');
  const list = page.getByRole('group', { name: 'Camera' });
  await expect(list).toBeVisible();
  // Angle and Shot size come first, the rest of the platform list last.
  await expect(list.getByText('Angle', { exact: true })).toBeVisible();
  await expect(list.getByText('Shot size', { exact: true })).toBeVisible();
  await expect(list.getByText('Lens and look', { exact: true })).toBeVisible();

  // The list ends at its row's bottom edge, so it never runs past the bar.
  const rowBox = await cameraRow.boundingBox();
  const listBox = await page.locator('[data-dropdown-submenu]').boundingBox();
  expect(rowBox).not.toBeNull();
  expect(listBox).not.toBeNull();
  expect((listBox?.y ?? 0) + (listBox?.height ?? 0)).toBeLessThanOrEqual(
    (rowBox?.y ?? 0) + (rowBox?.height ?? 0) + 1,
  );

  await list.getByRole('menuitem', { name: /^Low Angle/ }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  const row = page.getByTestId('prompt-bar-context-row');
  await expect(row.getByText('Low Angle')).toBeVisible();
  await row.getByRole('button', { name: 'Remove Low Angle' }).click();
  await expect(row.getByText('Low Angle')).toHaveCount(0);
  await expectNoErrorOverlay(page);
});
