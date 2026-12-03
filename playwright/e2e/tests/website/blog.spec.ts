import { expect, test } from '@playwright/test';

/**
 * The blog lists its articles in the app's masonry, the same as the creator
 * wall: one column on a phone, two on a tablet, three on a desktop, never four.
 */
test.describe('Blog masonry', () => {
  const widths = [
    { columns: 1, width: 390 },
    { columns: 2, width: 700 },
    { columns: 3, width: 1280 },
    { columns: 3, width: 1920 },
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

      const tiles = page
        .getByRole('region', { name: 'Articles' })
        .locator('[data-masonry-item]');
      test.skip(
        (await tiles.count()) < 4,
        'Fewer than four articles are published in this environment',
      );

      await expect
        .poll(() =>
          tiles.evaluateAll(
            (items) =>
              new Set(
                items.map((item) =>
                  Math.round(item.getBoundingClientRect().left),
                ),
              ).size,
          ),
        )
        .toBe(columns);
    });
  }
});
