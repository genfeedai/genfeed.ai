import { expect, test } from '@playwright/test';

/**
 * The blog lists its articles as the same masonry as the creator wall: one
 * column on a phone, two on a tablet, three on a desktop, never four.
 */
test.describe('Blog masonry', () => {
  const widths = [
    { columns: '1', width: 390 },
    { columns: '2', width: 700 },
    { columns: '3', width: 1280 },
    { columns: '3', width: 1920 },
  ];

  for (const { columns, width } of widths) {
    test(`lists articles in ${columns} column(s) at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ height: 900, width });
      await page.goto('/blog', { waitUntil: 'domcontentloaded' });
      await expect(
        page.getByRole('heading', { level: 1, name: 'Genfeed blog' }),
      ).toBeVisible();

      const list = page.getByRole('region', { name: 'Articles' }).locator('ul');
      test.skip(
        (await list.count()) === 0,
        'No article is published in this environment',
      );

      await expect
        .poll(() => list.evaluate((el) => getComputedStyle(el).columnCount))
        .toBe(columns);
    });
  }
});
