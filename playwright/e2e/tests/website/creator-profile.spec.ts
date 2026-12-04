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
 * The one-line footer under a creator's page, on a phone: the four links stay
 * on one row with thumb-sized targets, Join Genfeed spans the footer, and
 * nothing pushes the page wider than the screen. Needs the public API with
 * the Genfeed brand's page, so it stands down where that page is not served.
 */
test.describe('Creator profile: mobile footer', () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { height: 844, width: 390 },
  });

  test('keeps the links on one row and Join Genfeed full width', async ({
    page,
  }) => {
    const response = await page.goto('/@genfeedai', {
      waitUntil: 'networkidle',
    });
    test.skip(
      response?.status() !== 200,
      'the Genfeed brand page is not served here',
    );

    // The footer sits inside <main>, so it has no contentinfo landmark: find it
    // by its labelled navigation.
    const nav = page.getByRole('navigation', { exact: true, name: 'Genfeed' });
    await nav.scrollIntoViewIfNeeded();
    await expect(nav).toBeVisible();

    const links = await Promise.all(
      ['Pricing', 'Docs', 'Terms', 'Privacy'].map((name) =>
        nav.getByRole('link', { name, exact: true }).boundingBox(),
      ),
    );
    const tops = new Set<number>();
    for (const box of links) {
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      tops.add(Math.round(box?.y ?? -1));
    }
    expect(tops.size).toBe(1);

    const join = await nav
      .getByRole('link', { name: 'Join Genfeed' })
      .boundingBox();
    const navBox = await nav.boundingBox();
    expect(join?.width ?? 0).toBeGreaterThan((navBox?.width ?? 0) - 40);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
