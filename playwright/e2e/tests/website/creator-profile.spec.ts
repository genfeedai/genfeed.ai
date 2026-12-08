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
    '/@no-such-creator-handle?type=images',
    '/@no-such-creator-handle/posts',
    '/@no-such-creator-handle/articles',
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
 * on one row with thumb-sized targets, "Made with Genfeed" leads to the landing
 * page, there is no sign-up button, and nothing pushes the page wider than the
 * screen. Needs the public API with the Genfeed brand's page, so it stands
 * down where that page is not served.
 */
test.describe('Creator profile: mobile footer', () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { height: 844, width: 390 },
  });

  test('keeps the links on one row and has no Join Genfeed button', async ({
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

    await expect(
      nav.getByRole('link', { name: 'Made with Genfeed' }),
    ).toHaveAttribute('href', /^\/(\?ref=[a-z0-9]+)?$/);
    await expect(nav.getByRole('link', { name: 'Join Genfeed' })).toHaveCount(
      0,
    );

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

/**
 * The profile page is one centered 640px column: the actions and socials are
 * full-width buttons, the top and latest posts and the latest articles follow,
 * each kind ends in a full-width "See all" button to its own page (/posts,
 * /articles), and the page has no tab bar. Needs the public API with the Genfeed brand's
 * page, so it stands down where that page is not served.
 */
for (const viewport of [
  { height: 844, name: 'phone', width: 390 },
  { height: 900, name: 'desktop', width: 1440 },
]) {
  test.describe(`Creator profile: layout on a ${viewport.name}`, () => {
    test.use({ viewport: { height: viewport.height, width: viewport.width } });

    test('is one column with full-width buttons and no tab bar', async ({
      page,
    }) => {
      const response = await page.goto('/@genfeedai', {
        waitUntil: 'networkidle',
      });
      test.skip(
        response?.status() !== 200,
        'the Genfeed brand page is not served here',
      );

      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(
        page.getByRole('navigation', { name: 'Profile sections' }),
      ).toHaveCount(0);

      const column = await page
        .getByRole('heading', { level: 1 })
        .evaluate((heading) => {
          const box = heading.closest('div[class*="max-w-"]');
          if (!box) {
            return null;
          }
          // The column pads its sides: the buttons span the content box.
          const rect = box.getBoundingClientRect();
          const style = getComputedStyle(box);
          const left = Number.parseFloat(style.paddingLeft);
          const right = Number.parseFloat(style.paddingRight);
          return {
            left: rect.left + left,
            width: rect.width - left - right,
          };
        });
      expect(column?.width ?? 0).toBeLessThanOrEqual(640);

      // Every "See all" button spans the column, edge to edge, and opens the
      // kind's own page.
      const more = page.getByRole('link', { name: /^See all \d+ / });
      const count = await more.count();
      for (let index = 0; index < count; index += 1) {
        const box = await more.nth(index).boundingBox();
        expect(Math.abs((box?.width ?? 0) - (column?.width ?? 0))).toBeLessThan(
          2,
        );
        expect(Math.abs((box?.x ?? 0) - (column?.left ?? 0))).toBeLessThan(2);
        await expect(more.nth(index)).toHaveAttribute(
          'href',
          /^\/@genfeedai\/(posts|articles)$/,
        );
      }

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });

    test('the posts and articles pages have no tab bar and no switch', async ({
      page,
    }) => {
      for (const path of ['/@genfeedai/posts', '/@genfeedai/articles']) {
        const response = await page.goto(path, { waitUntil: 'networkidle' });
        test.skip(
          response?.status() !== 200,
          'the Genfeed brand page is not served here',
        );

        await expect(
          page.getByRole('navigation', { name: 'Breadcrumb' }),
        ).toBeVisible();
        await expect(
          page.getByRole('navigation', { name: 'Profile sections' }),
        ).toHaveCount(0);
        await expect(page.getByRole('tab')).toHaveCount(0);
        await expect(page.locator('a[href*="page="]')).toHaveCount(0);
      }
    });
  });
}

/**
 * A public post page sits on the blog article's grid: a breadcrumb back to the
 * creator and the posts page, the body in a reading column at full contrast,
 * and a long post's headings in an outline. The posts page lists everything the
 * creator published. Both need the public API with a post on the Genfeed
 * brand's page, so they stand down where there is none.
 */
test.describe('Creator profile: posts', () => {
  test('lists every post at /posts', async ({ page }) => {
    const response = await page.goto('/@genfeedai/posts', {
      waitUntil: 'networkidle',
    });
    test.skip(
      response?.status() !== 200,
      'the Genfeed brand page is not served here',
    );

    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      'Posts by',
    );
    await expect(
      page.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toBeVisible();
  });

  test('lists every article at /articles', async ({ page }) => {
    const response = await page.goto('/@genfeedai/articles', {
      waitUntil: 'networkidle',
    });
    test.skip(
      response?.status() !== 200,
      'the Genfeed brand page is not served here',
    );

    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      'Articles by',
    );
    await expect(
      page.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toBeVisible();
    await expect(
      page.locator('a[href^="/@genfeedai/articles/"]').first(),
    ).toBeVisible();
  });

  test('opens a post on the article layout with a readable body', async ({
    page,
  }) => {
    const response = await page.goto('/@genfeedai/posts', {
      waitUntil: 'networkidle',
    });
    test.skip(
      response?.status() !== 200,
      'the Genfeed brand page is not served here',
    );
    const postLink = page.locator('a[href*="/@genfeedai/posts/"]').first();
    test.skip(
      (await postLink.count()) === 0,
      'the Genfeed brand has no public post here',
    );

    await postLink.click();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(
      page
        .getByRole('navigation', { name: 'Breadcrumb' })
        .getByRole('link', { name: 'posts' }),
    ).toHaveAttribute('href', '/@genfeedai/posts');

    // On a wide screen the chapters sit in a rail to the left of the title.
    await page.setViewportSize({ height: 900, width: 1440 });
    const outline = page.getByRole('navigation', { name: 'On this page' });
    if ((await outline.count()) > 0) {
      const outlineBox = await outline.boundingBox();
      const titleBox = await page
        .getByRole('heading', { level: 1 })
        .boundingBox();
      expect(outlineBox?.x ?? Number.POSITIVE_INFINITY).toBeLessThan(
        titleBox?.x ?? 0,
      );
    }

    const body = page.getByTestId('post-body');
    if ((await body.count()) > 0) {
      // The copy is full contrast, not the dimmed muted tone it had.
      const color = await body
        .locator('p')
        .first()
        .evaluate((element) => getComputedStyle(element).color);
      expect(color).not.toMatch(/,\s*0\.\d+\)$/);
    }
  });
});
