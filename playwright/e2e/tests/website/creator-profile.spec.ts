import { expect, test } from '@playwright/test';

/**
 * A creator profile that does not exist (or is not public) answers a real 404
 * and shows the site's "Page not found" page. A shared boundary once swallowed
 * the framework's not-found signal, so visitors saw "Something went wrong"
 * with a minified React error instead.
 */
test.describe('Creator profile: unknown handle', () => {
  for (const path of [
    '/@no-such-creator-handle',
    '/@no-such-creator-handle?type=posts',
    '/@no-such-creator-handle/articles/no-such-article',
  ]) {
    test(`${path} shows the not found page`, async ({ page }) => {
      const response = await page.goto(path, { waitUntil: 'networkidle' });

      expect(response?.status()).toBe(404);
      await expect(
        page.getByRole('heading', { name: 'Page not found' }),
      ).toBeVisible();
      await expect(page.getByText('Something went wrong')).toHaveCount(0);
    });
  }
});

/**
 * The footer under a creator's page on a phone: links keep a thumb-sized
 * target and Join Genfeed spans the row instead of hiding at the right edge.
 */
test.describe('Creator profile: mobile footer', () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test('Join Genfeed spans the row and links are tappable', async ({
    page,
  }) => {
    const handle = process.env.E2E_CREATOR_HANDLE || 'vincentshipsit';
    await page.goto(`/@${handle}`, { waitUntil: 'networkidle' });

    const footer = page.getByRole('navigation', { name: 'Genfeed' });
    await footer.scrollIntoViewIfNeeded();

    const join = footer.getByRole('link', { name: 'Join Genfeed' });
    const joinBox = await join.boundingBox();
    expect(joinBox?.width ?? 0).toBeGreaterThan(390 - 48);

    for (const name of ['Pricing', 'Docs', 'Terms', 'Privacy']) {
      const box = await footer.getByRole('link', { name }).boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(40);
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
  });
});
