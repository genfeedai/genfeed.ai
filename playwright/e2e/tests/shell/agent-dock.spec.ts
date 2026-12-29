import { brandPath } from '@e2e/utils/app-chrome';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page } from '@playwright/test';
import {
  mockActiveSubscription,
  mockLibraryData,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { expectNoErrorOverlay } from '../../utils/route-assertions';
import { openSidePanelTab, sidePanelToggle } from '../../utils/side-panel';

/**
 * On product pages the agent is the Chat tab of the side panel. The panel is a
 * full-height column beside the page; ⌘J / Ctrl+J opens Chat in it and closes
 * it again. `/agent` is the conversation itself, so the panel does not offer
 * Chat there. The panel stays a column down to `md`; on phones it is a drawer.
 *
 * @module agent-dock.spec
 */

async function openLibrary(page: Page): Promise<void> {
  await page.goto(brandPath(APP_ROUTES.LIBRARY.IMAGES), {
    waitUntil: 'domcontentloaded',
  });
  await expect(sidePanelToggle(page)).toBeEnabled();
}

test.describe('Agent dock', () => {
  test.setTimeout(90_000);

  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockLibraryData(authenticatedPage);
  });

  for (const shortcut of ['Meta+j', 'Control+j']) {
    test(`opens with ${shortcut}, shows the conversation and closes again`, async ({
      authenticatedPage: page,
    }) => {
      await page.setViewportSize({ height: 900, width: 1440 });
      await page.addInitScript(() => window.localStorage.clear());
      await openLibrary(page);

      const dock = page.getByRole('tabpanel', { name: 'Chat' });
      const toggle = sidePanelToggle(page);
      await expect(dock).toHaveCount(0);
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');

      await page.keyboard.press(shortcut);

      await expect(dock).toBeVisible();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      // The conversation and its composer render in the panel. (The mocked
      // agent stream is offline in E2E, so the composer is disabled and cannot
      // take focus; the unit tests cover focusing it.)
      await expect(
        dock.getByRole('textbox', { name: 'Conversation prompt' }),
      ).toBeVisible();
      // The panel is a column of its own beside the page: it starts at the top
      // of the window, level with the top bar, and ends with the canvas.
      const canvas = page.getByRole('region', {
        name: 'Primary workspace canvas',
      });
      const [canvasBox, panelBox, topbarBox] = await Promise.all([
        canvas.boundingBox(),
        page.locator('#workspace-context-inspector').boundingBox(),
        page.getByTestId('app-topbar-shell').boundingBox(),
      ]);
      expect(panelBox?.x ?? 0).toBeGreaterThanOrEqual(
        (canvasBox?.x ?? 0) + (canvasBox?.width ?? 0) - 1,
      );
      expect(
        Math.abs((panelBox?.y ?? 0) - (topbarBox?.y ?? 0)),
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(
          (panelBox?.y ?? 0) +
            (panelBox?.height ?? 0) -
            ((canvasBox?.y ?? 0) + (canvasBox?.height ?? 0)),
        ),
      ).toBeLessThanOrEqual(1);
      expect((panelBox?.x ?? 0) + (panelBox?.width ?? 0)).toBe(1440);

      await page.keyboard.press(shortcut);
      await expect(dock).toHaveCount(0);
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expectNoErrorOverlay(page);
    });
  }

  test('restores the open panel after reload', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await openLibrary(page);
    const dock = page.getByRole('tabpanel', { name: 'Chat' });
    const toggle = sidePanelToggle(page);
    await page.keyboard.press('Meta+j');
    await expect(dock).toBeVisible();

    await page.reload({ waitUntil: 'domcontentloaded' });

    await expect(sidePanelToggle(page)).toBeEnabled();
    await expect(dock).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await toggle.click();
    await expect(dock).toHaveCount(0);
    await page.reload({ waitUntil: 'domcontentloaded' });

    await expect(sidePanelToggle(page)).toBeEnabled();
    await expect(dock).toHaveCount(0);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expectNoErrorOverlay(page);
  });

  test('hands off to the full conversation and leaves the panel on /agent', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await openLibrary(page);
    await openSidePanelTab(page, 'Chat');

    const dock = page.getByTestId('agent-dock');
    await expect(dock).toBeVisible();
    await page.getByTestId('side-panel-chat-full-page').click();

    await expect(page).toHaveURL(/\/agent(\/|$)/);
    // Wait for the page itself: before it renders, no dock proves nothing.
    await expect(page.getByTestId('agent-conversation-page')).toBeVisible();
    await expect(dock).toHaveCount(0);
    await expect(sidePanelToggle(page)).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  test('stays a side panel at a narrow desktop width', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1024 });
    await openLibrary(page);

    await openSidePanelTab(page, 'Chat');

    const dock = page.getByRole('tabpanel', { name: 'Chat' });
    await expect(dock).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Side Panel' })).toHaveCount(
      0,
    );
    const panel = page.locator('#workspace-context-inspector');
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(box?.x).toBeGreaterThan(400);
    await expectNoErrorOverlay(page);
  });

  test('opens in the drawer on mobile', async ({ authenticatedPage: page }) => {
    await page.setViewportSize({ height: 844, width: 390 });
    await openLibrary(page);

    await openSidePanelTab(page, 'Chat');

    const sheet = page.getByRole('dialog', { name: 'Side Panel' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('tab', { name: 'Chat' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
  });
});
