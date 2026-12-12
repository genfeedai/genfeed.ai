import path from 'node:path';
import { brandPath } from '@e2e/utils/app-chrome';
import { IngredientCategory } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page, Route } from '@playwright/test';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';

/**
 * Hover play in the Library. A list row's thumbnail is a 40px still frame, so
 * hovering it plays the video in a larger card; a grid tile plays in place.
 * Both start muted and expose separate playback and sound controls.
 *
 * @module library-list-video-hover-preview.spec
 */

const VIDEO_ID = 'library-list-video-hover-e2e';
const VIDEO_FIXTURE = path.join(
  process.cwd(),
  'playwright/e2e/fixtures/media/studio-clip.mp4',
);

async function mockLibrary(page: Page): Promise<void> {
  await page.route('**/cdn.genfeed.ai/mock/**', async (route: Route) => {
    await route.fulfill({ contentType: 'video/mp4', path: VIDEO_FIXTURE });
  });

  await page.route('**/v1/ingredients**', async (route: Route) => {
    const { pathname } = new URL(route.request().url());
    if (
      route.request().method() !== 'GET' ||
      /\/(summary|posts|children)$/.test(pathname)
    ) {
      await route.fallback();
      return;
    }
    await route.fulfill({
      json: {
        data: [
          {
            attributes: {
              brandId: 'brand-1',
              category: IngredientCategory.VIDEO,
              cdnUrl: `https://cdn.genfeed.ai/mock/${VIDEO_ID}.mp4`,
              createdAt: '2026-12-11T10:00:00.000Z',
              height: 1920,
              metadata: { label: 'Vertical reel', model: 'kling-v4.0' },
              organizationId: 'mock-org-id-e2e-test',
              scope: 'USER',
              status: 'GENERATED',
              thumbnailUrl:
                'https://cdn.genfeed.ai/assets/placeholders/portrait.jpg',
              width: 1080,
            },
            id: VIDEO_ID,
            type: 'ingredients',
          },
        ],
        meta: { page: 1, pageSize: 100, totalCount: 1 },
      },
    });
  });
}

test.describe('Library list — video hover preview', () => {
  test.setTimeout(90_000);

  test('plays the video while the pointer is on its thumbnail', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await mockLibrary(page);
    await page.goto(`${brandPath(APP_ROUTES.LIBRARY.VIDEOS)}&view=list`, {
      waitUntil: 'domcontentloaded',
    });

    const trigger = page.getByTestId('ingredient-video-hover-trigger').first();
    await expect(trigger).toBeVisible();
    await expect(
      page.getByTestId('ingredient-video-hover-preview'),
    ).toHaveCount(0);

    await trigger.hover();

    const card = page.getByTestId('ingredient-video-hover-preview');
    await expect(card).toBeVisible();
    const video = card.locator('video');
    await expect
      .poll(() =>
        video.evaluate(
          (el: HTMLVideoElement) => !el.paused && el.currentTime > 0,
        ),
      )
      .toBe(true);

    await page.mouse.move(5, 5);
    await expect(card).toHaveCount(0);
  });

  test('turns sound on from the button in the hover card', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await mockLibrary(page);
    await page.goto(`${brandPath(APP_ROUTES.LIBRARY.VIDEOS)}&view=list`, {
      waitUntil: 'domcontentloaded',
    });

    await page.getByTestId('ingredient-video-hover-trigger').first().hover();
    const card = page.getByTestId('ingredient-video-hover-preview');
    await expect(card).toBeVisible();
    const video = card.locator('video');
    await expect
      .poll(() => video.evaluate((el: HTMLVideoElement) => el.muted))
      .toBe(true);

    await card.getByRole('button', { name: 'Turn sound on' }).click();
    await expect
      .poll(() =>
        video.evaluate(
          (el: HTMLVideoElement) =>
            !el.muted && !el.paused && el.currentTime > 0,
        ),
      )
      .toBe(true);

    await card.getByRole('button', { name: 'Turn sound off' }).click();
    await expect
      .poll(() => video.evaluate((el: HTMLVideoElement) => el.muted))
      .toBe(true);
  });
});

test.describe('Library grid — preview controls', () => {
  test.setTimeout(90_000);

  test('pauses, resumes and unmutes without opening the inspector', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await mockLibrary(page);
    await page.goto(`${brandPath(APP_ROUTES.LIBRARY.VIDEOS)}&view=grid`, {
      waitUntil: 'domcontentloaded',
    });

    const tile = page.locator('[data-masonry-item]').first();
    await expect(tile).toBeVisible();
    await expect(page.getByTestId('video-sound-toggle')).toHaveCount(0);

    await tile.hover();
    const video = tile.locator('video');
    await expect
      .poll(() =>
        video.evaluate(
          (el: HTMLVideoElement) =>
            el.muted && !el.paused && el.currentTime > 0,
        ),
      )
      .toBe(true);

    const pause = tile.getByRole('button', { name: 'Pause preview' });
    await expect(pause).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await pause.click();
    await expect(video).toHaveJSProperty('paused', true);
    await tile.getByRole('button', { name: 'Play preview' }).click();
    await expect(video).toHaveJSProperty('paused', false);
    await expect(video).toHaveJSProperty('muted', true);

    await tile.getByRole('button', { name: 'Turn sound on' }).click();
    await expect
      .poll(() =>
        video.evaluate((el: HTMLVideoElement) => !el.muted && !el.paused),
      )
      .toBe(true);
    await expect(
      tile.getByRole('button', { name: 'Turn sound off' }),
    ).toBeVisible();

    await expect(page).not.toHaveURL(/[?&]selected=/);
    await expect(
      page.getByRole('complementary', { name: 'Asset details' }),
    ).toHaveCount(0);

    // Empty page area: the corner holds a tooltip trigger, which a tile treats
    // as a menu and stays hovered for.
    await page.mouse.move(1000, 600);
    await expect(video).toHaveJSProperty('paused', true);
    await expect(page.getByTestId('video-sound-toggle')).toHaveCount(0);
  });
});
