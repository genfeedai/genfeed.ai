import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { expect, test } from '../../fixtures/auth.fixture';

const SCREENS = [
  { height: 700, name: 'laptop', width: 1100 },
  { height: 844, name: 'phone', width: 390 },
];

test.describe('Admin elements header', () => {
  test.setTimeout(90_000);

  for (const { height, name, width } of SCREENS) {
    test(`keeps the tabs clear of the search field on a ${name}`, async ({
      adminPage: page,
    }) => {
      await page.setViewportSize({ height, width });
      await page.goto(APP_ROUTES.ADMIN.CONTENT.ELEMENTS_CAMERAS, {
        waitUntil: 'domcontentloaded',
      });

      const row = page.getByTestId('section-topbar-leading');
      const tabs = row.getByTestId('section-topbar-tabs');
      await expect(tabs).toBeVisible({ timeout: 60_000 });

      const searchBox = await row.locator(':scope > *').first().boundingBox();
      const tabsBox = await tabs.boundingBox();
      if (!searchBox || !tabsBox) {
        throw new Error('The search field and the tabs must be on screen');
      }

      const isBesideSearch = tabsBox.x >= searchBox.x + searchBox.width;
      const isBelowSearch = tabsBox.y >= searchBox.y + searchBox.height;
      expect(isBesideSearch || isBelowSearch).toBe(true);
      expect(tabsBox.x).toBeGreaterThanOrEqual(0);
      expect(tabsBox.x + tabsBox.width).toBeLessThanOrEqual(width);
      expect(searchBox.width).toBeGreaterThan(150);
    });
  }
});
