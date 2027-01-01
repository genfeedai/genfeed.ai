import { expect, type Locator, type Page } from '@playwright/test';

/** The top bar's one button for the side panel. */
export function sidePanelToggle(page: Page): Locator {
  return page.getByTestId('topbar-side-panel-toggle');
}

/**
 * Opens the panel on the page's own record. A page that is still loading adds
 * its Details tab after the panel is open, and the tab has to be picked then.
 */
export async function openSidePanelDetails(page: Page): Promise<void> {
  await sidePanelToggle(page).click();
  await page.getByRole('tab', { exact: true, name: 'Details' }).click();
}

/** Opens a tab from the panel's "Open a Tab" list. */
export async function openSidePanelTab(
  page: Page,
  name: string,
): Promise<void> {
  const toggle = sidePanelToggle(page);
  await expect(toggle).toBeEnabled();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click();
  }
  const list = page.getByTestId('side-panel-list');
  if (!(await list.isVisible())) {
    await page.getByRole('button', { exact: true, name: 'Open a Tab' }).click();
  }
  await list.getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect(page.getByRole('tab', { exact: true, name })).toHaveAttribute(
    'aria-selected',
    'true',
  );
}
