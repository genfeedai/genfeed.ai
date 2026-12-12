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
    '/@no-such-creator-handle/analytics',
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
 * The footer under a creator's page, on a phone: centred, the small Genfeed
 * logo in line with the four links (thumb-sized targets), a "Create your
 * account" link to sign-up, the copyright line, and nothing pushing the page
 * wider than the screen. Needs the public API with the Genfeed brand's page, so
 * it stands down where that page is not served.
 */
test.describe('Creator profile: mobile footer', () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { height: 844, width: 390 },
  });

  test('has the logo in line with every link and a sign-up link', async ({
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

    const logo = nav.getByRole('link', { name: 'Genfeed.ai home' });
    await expect(logo).toHaveAttribute('href', /^\/(\?ref=[a-z0-9]+)?$/);

    // The logo and the links share one row: the same vertical centre.
    const links = ['Pricing', 'Docs', 'Terms', 'Privacy'].map((name) =>
      nav.getByRole('link', { name, exact: true }),
    );
    const boxes = await Promise.all(
      [logo, ...links].map((link) => link.boundingBox()),
    );
    const centres = new Set<number>();
    for (const box of boxes) {
      centres.add(Math.round((box?.y ?? -1) + (box?.height ?? 0) / 2));
    }
    expect(centres.size).toBe(1);
    for (const box of boxes.slice(1)) {
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    await expect(
      nav.getByRole('link', { name: 'Create your account' }),
    ).toHaveAttribute('href', /sign-up/);
    await expect(nav.getByText(/ALL RIGHTS RESERVED/)).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

/**
 * The profile header: Analytics beside Support when the creator shows their
 * numbers, and one logo button per connected social, equal in width within a
 * row and never more than three to a row.
 */
test.describe('Creator profile: header and socials', () => {
  test('puts the social logo buttons in equal-width rows of at most three', async ({
    page,
  }) => {
    const response = await page.goto('/@genfeedai', {
      waitUntil: 'networkidle',
    });
    test.skip(
      response?.status() !== 200,
      'the Genfeed brand page is not served here',
    );

    const socials = page.getByRole('list', { name: 'Socials' });
    test.skip(
      (await socials.count()) === 0,
      'the Genfeed brand has no connected social here',
    );

    const boxes = await socials.getByRole('link').evaluateAll((links) =>
      links.map((link) => {
        const rect = link.getBoundingClientRect();
        return { top: Math.round(rect.top), width: Math.round(rect.width) };
      }),
    );
    const rows = new Map<number, number[]>();
    for (const box of boxes) {
      rows.set(box.top, [...(rows.get(box.top) ?? []), box.width]);
    }
    for (const widths of rows.values()) {
      expect(widths.length).toBeLessThanOrEqual(3);
      expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
    }
  });

  test('opens the public analytics page from the Analytics button', async ({
    page,
  }) => {
    const response = await page.goto('/@genfeedai', {
      waitUntil: 'networkidle',
    });
    test.skip(
      response?.status() !== 200,
      'the Genfeed brand page is not served here',
    );

    const analytics = page.getByRole('link', { name: 'Analytics' });
    test.skip(
      (await analytics.count()) === 0,
      'the Genfeed brand does not show its analytics here',
    );

    await expect(analytics).toHaveAttribute('href', '/@genfeedai/analytics');
    await analytics.click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      'Analytics for',
    );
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
 * No empty space in a creator's article grid: every row of cards, the last one
 * included, ends at the right edge of the grid, so a lone card fills its row
 * and two share it. Posts are not in this grid: they sit on the masonry, each
 * at its media's own height (see the video test below). Needs the public API
 * with articles on the Genfeed brand's page, so each case stands down where
 * there are none.
 */
for (const viewport of [
  { height: 844, name: 'phone', width: 390 },
  { height: 900, name: 'desktop', width: 1440 },
]) {
  test.describe(`Creator profile: article grid fills its rows on a ${viewport.name}`, () => {
    test.use({ viewport: { height: viewport.height, width: viewport.width } });

    for (const path of ['/@genfeedai', '/@genfeedai/articles']) {
      test(`${path} has no gap at the end of a row`, async ({ page }) => {
        const response = await page.goto(path, { waitUntil: 'networkidle' });
        test.skip(
          response?.status() !== 200,
          'the Genfeed brand page is not served here',
        );

        const gaps = await page.evaluate(() => {
          const grids = new Set<Element>();
          for (const link of document.querySelectorAll(
            'main a[href*="/@genfeedai/articles/"]',
          )) {
            // The tile sits directly in its grid, inside a link or a div.
            const grid = link.closest('div.flex-wrap');
            if (grid) {
              grids.add(grid);
            }
          }
          const found: { right: number; row: number; grid: number }[] = [];
          for (const grid of grids) {
            const edge = grid.getBoundingClientRect().right;
            const rows = new Map<number, number>();
            for (const tile of Array.from(grid.children)) {
              const rect = tile.getBoundingClientRect();
              const top = Math.round(rect.top);
              rows.set(top, Math.max(rows.get(top) ?? 0, rect.right));
            }
            for (const [row, right] of rows) {
              found.push({ grid: edge, right, row });
            }
          }
          return found;
        });

        test.skip(gaps.length === 0, 'the Genfeed brand has no articles here');
        for (const gap of gaps) {
          expect(Math.abs(gap.grid - gap.right)).toBeLessThanOrEqual(1);
        }
      });
    }
  });
}

/**
 * A video in a creator's posts is drawn at its own frame: a vertical clip is
 * taller than it is wide, never cropped to a landscape strip, and plays on
 * hover with a round sound button. The tiles sit on the masonry, so none
 * overlaps another. Needs a public video post on the profile, so each case
 * stands down where there is none.
 */
for (const handle of ['genfeedai', 'vitaedotai', 'easyrenderai']) {
  for (const viewport of [
    { height: 844, name: 'phone', width: 390 },
    { height: 900, name: 'desktop', width: 1440 },
  ]) {
    test.describe(`Creator profile: @${handle} videos on a ${viewport.name}`, () => {
      test.use({
        viewport: { height: viewport.height, width: viewport.width },
      });

      test('draws each video at its own frame, with no tile on top of another', async ({
        page,
      }) => {
        const response = await page.goto(`/@${handle}`, {
          waitUntil: 'networkidle',
        });
        test.skip(response?.status() !== 200, `@${handle} is not served here`);

        const videos = page.locator(
          `main a[href*="/@${handle}/posts/"] ~ span video`,
        );
        test.skip(
          (await videos.count()) === 0,
          `@${handle} has no video post here`,
        );

        for (let index = 0; index < (await videos.count()); index += 1) {
          const video = videos.nth(index);
          await video.scrollIntoViewIfNeeded();
          await expect
            .poll(() => video.evaluate((el: HTMLVideoElement) => el.readyState))
            .toBeGreaterThanOrEqual(1);

          const { box, natural } = await video.evaluate(
            (el: HTMLVideoElement) => {
              const rect = el.getBoundingClientRect();
              return {
                box: rect.width / rect.height,
                natural: el.videoWidth / el.videoHeight,
              };
            },
          );
          // The frame on screen is the file's own frame, not a crop of it.
          expect(Math.abs(box - natural) / natural).toBeLessThan(0.02);
        }

        const rects = await page
          .locator('main .masonry-item')
          .evaluateAll((items) =>
            items.map((item) => {
              const rect = item.getBoundingClientRect();
              return {
                bottom: rect.bottom,
                left: rect.left,
                right: rect.right,
                top: rect.top,
              };
            }),
          );
        for (const [i, a] of rects.entries()) {
          for (const b of rects.slice(i + 1)) {
            const overlaps =
              a.left < b.right - 1 &&
              b.left < a.right - 1 &&
              a.top < b.bottom - 1 &&
              b.top < a.bottom - 1;
            expect(overlaps).toBe(false);
          }
        }
      });
    });
  }
}

test.describe('Creator profile: video hover', () => {
  test.use({ viewport: { height: 900, width: 1440 } });

  for (const handle of ['genfeedai', 'vitaedotai', 'easyrenderai']) {
    test(`@${handle} plays a video on hover and offers sound`, async ({
      page,
    }) => {
      const response = await page.goto(`/@${handle}`, {
        waitUntil: 'networkidle',
      });
      test.skip(response?.status() !== 200, `@${handle} is not served here`);

      const video = page.locator('main video').first();
      test.skip(
        (await video.count()) === 0,
        `@${handle} has no video post here`,
      );

      // The tile's link covers the clip, so the mouse goes to the tile.
      await video.scrollIntoViewIfNeeded();
      await page.locator('main div.group:has(video)').first().hover();
      await expect(
        page.getByRole('button', { name: 'Turn sound on' }).first(),
      ).toBeVisible();
      await expect
        .poll(() => video.evaluate((el: HTMLVideoElement) => el.paused))
        .toBe(false);

      await page.mouse.move(0, 0);
      await expect(
        page.getByRole('button', { name: 'Turn sound on' }),
      ).toHaveCount(0);
      await expect
        .poll(() => video.evaluate((el: HTMLVideoElement) => el.paused))
        .toBe(true);
    });
  }
});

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

  test('shows post cards two across on a phone, one card per post group', async ({
    page,
  }) => {
    await page.setViewportSize({ height: 844, width: 390 });
    const response = await page.goto('/@genfeedai/posts', {
      waitUntil: 'networkidle',
    });
    test.skip(
      response?.status() !== 200,
      'the Genfeed brand page is not served here',
    );

    const cards = page.locator('main a[href*="/@genfeedai/posts/"]');
    test.skip(
      (await cards.count()) < 2,
      'the Genfeed brand has fewer than two public posts here',
    );

    // One link per card: a post that went out on several networks is not repeated.
    const hrefs = await cards.evaluateAll((links) =>
      links.map((link) => link.getAttribute('href')),
    );
    expect(new Set(hrefs).size).toBe(hrefs.length);

    const [first, second] = await Promise.all([
      cards.nth(0).boundingBox(),
      cards.nth(1).boundingBox(),
    ]);
    expect(Math.abs((first?.y ?? 0) - (second?.y ?? 1))).toBeLessThan(2);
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

/**
 * "Claim this profile" on a profile prepared for someone: it shows only when
 * the API says the profile can be claimed, and a click asks for the claim
 * email. The claim API is mocked; the profile page is real, so the test stands
 * down where the Genfeed brand's page is not served.
 */
test.describe('Creator profile: claim a prepared profile', () => {
  test('emails the claim link from the profile when it can be claimed', async ({
    page,
  }) => {
    const claims: string[] = [];
    await page.route('**/public/brands/*/claim', async (route) => {
      if (route.request().method() === 'POST') {
        claims.push(route.request().url());
        await route.fulfill({ status: 204 });
        return;
      }
      await route.fulfill({
        body: JSON.stringify({ data: { isClaimable: true } }),
        contentType: 'application/json',
        status: 200,
      });
    });

    const response = await page.goto('/@genfeedai', {
      waitUntil: 'domcontentloaded',
    });
    test.skip(
      response?.status() !== 200,
      'the Genfeed brand page is not served here',
    );

    await page.getByRole('button', { name: 'Claim this profile' }).click();

    await expect(page.getByRole('status')).toContainText(
      'We emailed the claim link',
    );
    expect(claims).toHaveLength(1);
  });

  test('shows no claim button on a profile that is not waiting to be claimed', async ({
    page,
  }) => {
    await page.route('**/public/brands/*/claim', (route) =>
      route.fulfill({
        body: JSON.stringify({ data: { isClaimable: false } }),
        contentType: 'application/json',
        status: 200,
      }),
    );

    const response = await page.goto('/@genfeedai', {
      waitUntil: 'networkidle',
    });
    test.skip(
      response?.status() !== 200,
      'the Genfeed brand page is not served here',
    );

    await expect(
      page.getByRole('button', { name: 'Claim this profile' }),
    ).toHaveCount(0);
  });
});
