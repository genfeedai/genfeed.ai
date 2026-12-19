import { brandPath } from '@e2e/utils/app-chrome';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page } from '@playwright/test';
import {
  mockActiveSubscription,
  mockLibraryData,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { expectNoErrorOverlay } from '../../utils/route-assertions';

/**
 * Product-page agent chrome is the Agent tab of the right-hand side panel. The
 * panel sits beside the page, under the one top bar; the topbar toggle and
 * ⌘J / Ctrl+J open and close it. `/agent` is the conversation itself, so the
 * panel closes and the topbar toggle is hidden there. The panel stays a side
 * panel down to `md`; only on phones is the agent a bottom sheet.
 *
 * @module agent-dock.spec
 */

async function openLibrary(page: Page): Promise<void> {
  await page.goto(brandPath(APP_ROUTES.LIBRARY.IMAGES), {
    waitUntil: 'domcontentloaded',
  });
  await expect(page.getByTestId('topbar-agent-dock-toggle')).toBeVisible();
  // The topbar renders before the lazy shell registers the dock shortcuts.
  await expect(page.getByTestId('topbar-agent-dock-toggle')).toBeEnabled();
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

      const dock = page.getByRole('region', { name: 'Agent' });
      const toggle = page.getByTestId('topbar-agent-dock-toggle');
      await expect(dock).toHaveCount(0);
      await expect(toggle).toHaveAccessibleName('Open agent');

      await page.keyboard.press(shortcut);

      await expect(dock).toBeVisible();
      await expect(toggle).toHaveAccessibleName('Close agent');
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByTestId('workspace-panel-title')).toHaveText(
        'Chat',
      );
      // The conversation and its composer render in the panel. (The mocked
      // agent stream is offline in E2E, so the composer is disabled and cannot
      // take focus; the unit tests cover focusing it.)
      await expect(
        dock.getByRole('textbox', { name: 'Conversation prompt' }),
      ).toBeVisible();
      // The panel shares the shell's one panel with the page: it sits beside
      // the page, starts with the page header and ends with the canvas, and
      // the top bar spans above both.
      const canvas = page.getByRole('region', {
        name: 'Primary workspace canvas',
      });
      const [canvasBox, headerBox, panelBox, topbarBox] = await Promise.all([
        canvas.boundingBox(),
        page.getByTestId('page-header').boundingBox(),
        page.locator('#workspace-context-inspector').boundingBox(),
        page.getByTestId('app-topbar-shell').boundingBox(),
      ]);
      expect(panelBox?.x ?? 0).toBeGreaterThanOrEqual(
        (canvasBox?.x ?? 0) + (canvasBox?.width ?? 0) - 1,
      );
      expect(
        Math.abs((panelBox?.y ?? 0) - (headerBox?.y ?? 0)),
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(
          (panelBox?.y ?? 0) +
            (panelBox?.height ?? 0) -
            ((canvasBox?.y ?? 0) + (canvasBox?.height ?? 0)),
        ),
      ).toBeLessThanOrEqual(1);
      expect(
        (topbarBox?.y ?? 0) + (topbarBox?.height ?? 0),
      ).toBeLessThanOrEqual((panelBox?.y ?? 0) + 1);
      expect(
        (topbarBox?.x ?? 0) + (topbarBox?.width ?? 0),
      ).toBeGreaterThanOrEqual((panelBox?.x ?? 0) + (panelBox?.width ?? 0) - 1);

      await page.keyboard.press(shortcut);
      await expect(dock).toHaveCount(0);
      await expect(toggle).toHaveAccessibleName('Open agent');
      await expectNoErrorOverlay(page);
    });
  }

  test('restores the open panel after reload', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await openLibrary(page);
    const dock = page.getByRole('region', { name: 'Agent' });
    const toggle = page.getByTestId('topbar-agent-dock-toggle');
    await page.keyboard.press('Meta+j');
    await expect(dock).toBeVisible();

    await page.reload({ waitUntil: 'domcontentloaded' });

    await expect(toggle).toBeEnabled();
    await expect(dock).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await toggle.click();
    await expect(dock).toHaveCount(0);
    await page.reload({ waitUntil: 'domcontentloaded' });

    await expect(toggle).toBeEnabled();
    await expect(dock).toHaveCount(0);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expectNoErrorOverlay(page);
  });

  test('hands off to the full conversation and closes on /agent', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await openLibrary(page);
    await page.getByTestId('topbar-agent-dock-toggle').click();

    // The agent page names its own conversation pane "Agent" too, so the dock
    // is told apart by its test id.
    const dock = page.getByTestId('agent-dock');
    await expect(dock).toBeVisible();
    await page.getByTestId('workspace-panel-full-page').click();

    await expect(page).toHaveURL(/\/agent(\/|$)/);
    // Wait for the page itself: before it renders, no dock proves nothing.
    await expect(page.getByTestId('agent-output-agent-pane')).toBeVisible();
    await expect(dock).toHaveCount(0);
    await expect(page.getByTestId('topbar-agent-dock-toggle')).toHaveCount(0);

    // Back on a product page the dock is ready but closed.
    await openLibrary(page);
    await expect(page.getByTestId('topbar-agent-dock-toggle')).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await expect(page.getByRole('region', { name: 'Agent' })).toHaveCount(0);
  });

  test('stays a side panel at a narrow desktop width', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1024 });
    await openLibrary(page);

    await page.getByTestId('topbar-agent-dock-toggle').click();

    const dock = page.getByRole('region', { name: 'Agent' });
    await expect(dock).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Agent' })).toHaveCount(0);
    const panel = page.locator('#workspace-context-inspector');
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(box?.x).toBeGreaterThan(400);
    await expectNoErrorOverlay(page);
  });

  test('opens as a bottom sheet on mobile', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 844, width: 390 });
    await openLibrary(page);

    await page.getByTestId('topbar-agent-dock-toggle').click();

    const sheet = page.getByRole('dialog', { name: 'Agent' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId('workspace-panel-header')).toHaveCount(1);
    // No close control in the sheet: Escape (or a tap outside) dismisses it.
    await expect(sheet.getByTestId('workspace-panel-close')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
  });
});
