import { expect, test } from '@playwright/test';

/**
 * The blog lays its articles out in the same masonry as the rest of the
 * product, capped at three columns however wide the screen is.
 */
test.describe('Blog: article masonry', () => {
  test('uses the shared masonry and never exceeds three columns', async ({
    page,
  }) => {
    await page.setViewportSize({ height: 1000, width: 2200 });
    await page.goto('/blog', { waitUntil: 'networkidle' });

    const masonry = page.locator('[data-masonry-layout="ordered"]').first();
    await expect(masonry).toBeVisible();

    const tiles = masonry.locator('[data-masonry-item]');
    await expect(tiles.first()).toBeVisible();

    const lefts = new Set<number>();
    for (const box of await Promise.all(
      (await tiles.all()).map((tile) => tile.boundingBox()),
    )) {
      if (box) {
        lefts.add(Math.round(box.x));
      }
    }

    expect(lefts.size).toBeGreaterThan(0);
    expect(lefts.size).toBeLessThanOrEqual(3);
  });
});
