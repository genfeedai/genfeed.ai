import { expect, test } from '../../fixtures/website.fixture';

/**
 * The work that leads the community page. Most clips are 9:16, so a tile wider
 * than it is tall cuts the head off whoever is talking. Needs public posts, so
 * it stands down where there are none.
 */
test.describe('Community: highlights', () => {
  for (const viewport of [
    { height: 844, name: 'phone', width: 390 },
    { height: 1024, name: 'tablet', width: 820 },
    { height: 900, name: 'desktop', width: 1440 },
  ]) {
    test(`the tiles beside the lead are tall on a ${viewport.name}`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto('/community', { waitUntil: 'load' });
      const tiles = page
        .getByRole('region', { name: 'Highlights' })
        .getByRole('listitem');
      test.skip((await tiles.count()) < 3, 'fewer than three highlights here');

      for (const tile of [tiles.nth(1), tiles.nth(2)]) {
        const box = await tile.boundingBox();
        expect(box?.height ?? 0).toBeGreaterThan(box?.width ?? 0);
      }
    });
  }
});
