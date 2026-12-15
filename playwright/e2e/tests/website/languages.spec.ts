import { expect, test } from '@playwright/test';

const PAGES = [
  { code: 'DE', path: '/de' },
  { code: 'DE', path: '/de/faq' },
  { code: 'DE', path: '/de/christmas' },
  { code: 'FR', path: '/fr/christmas' },
  { code: 'ES', path: '/es/christmas/photos' },
];

test.describe('Translated pages', () => {
  for (const { code, path } of PAGES) {
    // A page the browser renders differently is thrown away and drawn again, so
    // a tap in that moment is lost. Only a production build reports it.
    test(`${path} hydrates the page the server sent`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(path);

      const switcher = page
        .locator('header')
        .getByRole('button')
        .filter({ hasText: new RegExp(`^${code}$`) });
      const english = page.getByRole('menuitem', { name: 'English' });
      // The menu opens only once the page has hydrated.
      await expect(async () => {
        if (!(await english.isVisible())) {
          await switcher.click({ timeout: 1_000 });
        }
        await expect(english).toBeVisible({ timeout: 1_000 });
      }).toPass({ timeout: 15_000 });

      expect(errors).toEqual([]);
    });
  }
});
