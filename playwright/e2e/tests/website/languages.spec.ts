import { expect, type Page, test } from '../../fixtures/website.fixture';

/** The language menu opens only once the page has hydrated. */
const hasLanguageMenu = (code: string) => async (page: Page) => {
  const switcher = page
    .locator('header')
    .getByRole('button')
    .filter({ hasText: new RegExp(`^${code}$`) });
  const english = page.getByRole('menuitem', { name: 'English' });
  await expect(async () => {
    if (!(await english.isVisible())) {
      await switcher.click({ timeout: 1_000 });
    }
    await expect(english).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
};

/** The film landing hides the menu; its order link takes the ad tags then. */
const carriesAdTags = async (page: Page) => {
  await expect(
    page.locator('[data-landing-hero-cta] a[href*="/start"]'),
  ).toHaveAttribute('href', /utm_source=meta/);
};

const PAGES = [
  { isReady: hasLanguageMenu('DE'), path: '/de' },
  { isReady: hasLanguageMenu('DE'), path: '/de/faq' },
  { isReady: carriesAdTags, path: '/de/christmas?utm_source=meta' },
  { isReady: carriesAdTags, path: '/fr/christmas?utm_source=meta' },
  { isReady: hasLanguageMenu('ES'), path: '/es/christmas/photos' },
];

test.describe('Translated pages', () => {
  for (const { isReady, path } of PAGES) {
    // A page the browser renders differently is thrown away and drawn again, so
    // a tap in that moment is lost. Only a production build reports it.
    test(`${path} hydrates the page the server sent`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(path);
      await isReady(page);

      expect(errors).toEqual([]);
    });
  }
});
