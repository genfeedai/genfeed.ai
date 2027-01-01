import { expect, test } from '../../fixtures/website.fixture';

test.describe('Website Homepage', () => {
  test('loads and displays hero section', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL('/');
    // Page should have a heading
    const heading = page.locator('h1').first();
    await expect(heading).toBeVisible({ timeout: 10_000 });
  });

  test('hero has one sign-up action with the first payment in the label', async ({
    page,
  }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const actions = page.getByTestId('home-hero-actions');
    await expect(
      actions.getByRole('link', { name: 'Start for $5' }),
    ).toBeVisible();
    await expect(
      actions.getByRole('button', { name: 'Connect Agent' }),
    ).toHaveCount(0);
    await expect(actions.getByTestId('home-price-line')).toContainText(
      'Pay $5, get $10 worth of credits.',
    );
  });

  test('one brief plays through to eight finished drafts', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const board = page.getByTestId('home-brief-scene');
    await board.scrollIntoViewIfNeeded();
    await expect(board).toHaveAttribute('data-phase', 'done', {
      timeout: 20_000,
    });
    const posts = board.getByRole('button', {
      name: 'Example prompt for Posts',
    });
    await posts.hover();
    await expect(posts).toHaveAccessibleDescription(
      'Example prompt Write a launch post for X and LinkedIn.',
    );
  });

  test('reduced motion holds the first eight drafts with inspectable prompts', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(
      'One brief. A week of content.',
    );
    const board = page.getByTestId('home-brief-scene');
    await expect(board).toHaveAttribute('data-phase', 'first');
    await expect(
      board.getByRole('button', { name: /^Example prompt for / }),
    ).toHaveCount(8);
    const posts = board.getByRole('button', {
      name: 'Example prompt for Posts',
    });
    // The hover can land before the page has hydrated: retry until it opens.
    await expect(async () => {
      await page.mouse.move(0, 0);
      await posts.hover();
      await expect(posts).toHaveAccessibleDescription(
        'Example prompt Write a Monday launch post for X and LinkedIn.',
        { timeout: 1_000 },
      );
    }).toPass({ timeout: 15_000 });
    await page.mouse.move(0, 0);
    await expect(posts).toHaveAttribute('aria-expanded', 'false');
    await posts.focus();
    await posts.press('Escape');
    await expect(posts).toHaveAttribute('aria-expanded', 'false');
  });

  test('navigation bar is visible', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const nav = page.locator('nav').first();
    await expect(nav).toBeVisible();
  });

  test('footer is visible', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const footer = page.locator('footer').first();
    await expect(footer).toBeVisible();
  });

  test('page has correct title', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const title = await page.title();
    expect(title).toBeTruthy();
  });
});

/**
 * The trends scene: one app window. "Send remix" on the picked trend moves the
 * window to the ads page, and "Remix another" brings the wall back. Reduced
 * motion keeps the scene still, so every step here is the visitor's own click.
 */
test.describe('Homepage: trends to ads', () => {
  test.use({ reducedMotion: 'reduce' });

  test('Send remix turns the picked trend into an ad on the ads page', async ({
    page,
  }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const scene = page.getByTestId('home-trend-scene');
    await scene.scrollIntoViewIfNeeded();
    await expect(scene).toHaveAttribute('data-page', 'trends');

    // The click can land before the page has hydrated: retry until it takes.
    await expect(async () => {
      if ((await scene.getAttribute('data-page')) !== 'ads') {
        await scene
          .getByRole('button', { name: 'Send remix' })
          .click({ timeout: 1_000 });
      }
      await expect(scene).toHaveAttribute('data-page', 'ads', {
        timeout: 1_000,
      });
    }).toPass({ timeout: 15_000 });
    await expect(scene.getByText('app.genfeed.ai / ads')).toBeVisible();

    await scene.getByRole('button', { name: 'Remix another' }).click();
    await expect(scene).toHaveAttribute('data-page', 'trends');
  });
});

/** The scheduling scene: the post, scheduled, then live on every channel. */
test.describe('Homepage: schedule and publish', () => {
  test.use({ reducedMotion: 'reduce' });

  test('Schedule puts the post live on every channel', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const scene = page.getByTestId('home-publish-scene');
    await scene.scrollIntoViewIfNeeded();
    await expect(scene).toHaveAttribute('data-phase', 'published');

    // The click can land before the page has hydrated: retry until it takes.
    await expect(async () => {
      if ((await scene.getAttribute('data-phase')) !== 'draft') {
        await scene
          .getByRole('button', { name: 'Write another' })
          .click({ timeout: 1_000 });
      }
      await expect(scene).toHaveAttribute('data-phase', 'draft', {
        timeout: 1_000,
      });
    }).toPass({ timeout: 15_000 });

    await scene.getByRole('button', { exact: true, name: 'Schedule' }).click();
    await expect(scene).toHaveAttribute('data-phase', 'published');
    await expect(
      scene.locator('[data-testid="home-publish-channel"][data-live="true"]'),
    ).toHaveCount(5);
  });
});

/** The price strip lists every plan the pricing page sells, Creator included. */
test.describe('Homepage: price strip', () => {
  test('shows Creator and the introductory and renewal prices for Pro', async ({
    page,
  }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const pricing = page.locator('#pricing');
    await pricing.scrollIntoViewIfNeeded();
    await expect(pricing.getByText('Creator', { exact: true })).toBeVisible();
    await expect(pricing.getByText('$19')).toBeVisible();
    await expect(pricing.getByText('$39/mo', { exact: true })).toBeVisible();
    await expect(pricing.getByText('12 months at $39, then $49')).toBeVisible();
  });
});

/**
 * The proof wall uses the public profile's own tiles: each post links to its
 * page on the profile. It needs the public API, so it stands down where a
 * brand's own profile shows no posts either. A missing section alone fails.
 */
test.describe('Homepage: our own brands', () => {
  test('posts open their page on the public profile', async ({ page }) => {
    await page.goto('/@koropompom', { waitUntil: 'networkidle' });
    const profilePosts = page.locator('a[href*="/posts/"]');
    test.skip(
      (await profilePosts.count()) === 0,
      'The public API is not served here',
    );

    await page.goto('/', { waitUntil: 'networkidle' });
    const proof = page.getByTestId('home-proof');
    await expect(proof).toBeVisible();

    const href = await proof
      .locator('a[href*="/posts/"]')
      .first()
      .getAttribute('href');
    expect(href).toMatch(/^\/@[^/]+\/posts\/[^/]+$/);
  });
});
