import { expect, test } from '../../fixtures/website.fixture';

/**
 * The blog lists its articles on the same tile grid as the creator pages:
 * five columns at most on a wide screen, and every row, the last included,
 * runs to the right edge of the grid.
 */
test.describe('Blog: article tiles', () => {
  test('uses the shared tile grid and fills every row', async ({ page }) => {
    await page.setViewportSize({ height: 1000, width: 2200 });
    await page.goto('/blog', { waitUntil: 'networkidle' });

    const tiles = page.getByRole('link', { name: /^Article: / });
    await expect(tiles.first()).toBeVisible();

    const { columns, gaps } = await tiles.evaluateAll((links) => {
      const grid = links[0]?.parentElement;
      const gridRight = grid?.getBoundingClientRect().right ?? 0;
      const rows = new Map<number, { left: number; right: number }[]>();
      for (const link of links) {
        const rect = link.getBoundingClientRect();
        const row = rows.get(Math.round(rect.top)) ?? [];
        row.push({ left: Math.round(rect.left), right: rect.right });
        rows.set(Math.round(rect.top), row);
      }
      return {
        columns: Math.max(...[...rows.values()].map((row) => row.length)),
        gaps: [...rows.values()].map((row) =>
          Math.round(gridRight - Math.max(...row.map((tile) => tile.right))),
        ),
      };
    });

    expect(columns).toBeGreaterThan(0);
    expect(columns).toBeLessThanOrEqual(5);
    for (const gap of gaps) {
      expect(gap).toBeLessThanOrEqual(1);
    }
  });
});
