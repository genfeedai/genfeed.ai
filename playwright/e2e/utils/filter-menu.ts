import { expect, type Locator, type Page } from '@playwright/test';
import { openTopbarSearch } from './app-chrome';

/**
 * The shared `FilterMenu` (#7567) is one "Filters" button whose facets are
 * submenus: single-choice facets list `menuitemradio` rows, multi-choice
 * facets list `menuitemcheckbox` rows. Submenus are keyboard-operable, so the
 * helper opens one the same way a keyboard user does: focus the facet row,
 * press ArrowRight.
 */
export function filtersTrigger(scope: Page | Locator): Locator {
  return scope.getByRole('button', { name: /^Filters/ });
}

/**
 * From `md` up a page's search field, with its Filters menu inside, sits behind
 * the Search icon in the app top bar: open it when the page has one.
 */
export async function revealSearchFilters(page: Page): Promise<void> {
  const searchIcon = page
    .getByTestId('section-topbar-search')
    .filter({ visible: true });
  // Wait for the page's controls, whichever form they take.
  await expect(filtersTrigger(page).or(searchIcon).first()).toBeVisible();
  if (await searchIcon.first().isVisible()) {
    await openTopbarSearch(page);
  }
}

/**
 * Opens the Filters menu (when closed) and one facet's submenu, and returns
 * the submenu so callers pick its radio or checkbox rows. A facet row is named
 * its label followed by the current summary (for example "StatusAll"), hence
 * the prefix match. While the menu is open the rest of the page is aria-hidden
 * (Radix modal menu), so role queries outside it find nothing until it closes.
 */
export async function openFilterFacet(
  page: Page,
  facet: string,
  scope: Page | Locator = page,
): Promise<Locator> {
  const name = new RegExp(`^${facet}`);
  const row = page.getByRole('menuitem', { name });
  if (!(await row.isVisible())) {
    await revealSearchFilters(page);
    const trigger = filtersTrigger(scope);
    await expect(trigger).toBeVisible();
    await trigger.click();
  }

  await expect(row).toBeVisible();
  await row.focus();
  await row.press('ArrowRight');
  await expect(row).toHaveAttribute('aria-expanded', 'true');

  const submenu = page.getByRole('menu', { name });
  await expect(submenu).toBeVisible();
  return submenu;
}

/**
 * Picks one row (radio or checkbox) of one facet. Opens the submenu with the
 * keyboard on purpose: Playwright teleports the mouse, and Radix closes a
 * submenu when the pointer leaves its trigger without moving toward it, so a
 * click on the facet row followed by a click on an option never lands.
 */
export async function chooseFilterOption(
  page: Page,
  facet: string,
  option: RegExp,
  scope: Page | Locator = page,
): Promise<void> {
  const submenu = await openFilterFacet(page, facet, scope);
  await submenu.getByRole('menuitemradio', { name: option }).click();
}
