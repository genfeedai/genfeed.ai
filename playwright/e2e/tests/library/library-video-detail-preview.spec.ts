import { readFileSync } from 'node:fs';
import path from 'node:path';
import { brandPath } from '@e2e/utils/app-chrome';
import { IngredientCategory } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page, Route } from '@playwright/test';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';

/**
 * The asset detail panel of a Library video. A video without a stored poster
 * comes back with the generic Genfeed placeholder as its thumbnail; the panel
 * must show the video's own first frame, not that placeholder.
 *
 * @module library-video-detail-preview.spec
 */

const VIDEO_ID = 'library-video-detail-e2e';
const VIDEO_FIXTURE = path.join(
  process.cwd(),
  'playwright/e2e/fixtures/media/studio-clip.mp4',
);

async function mockLibrary(page: Page): Promise<void> {
  const mp4 = readFileSync(VIDEO_FIXTURE);
  await page.route('**/cdn.genfeed.ai/mock/**', async (route: Route) => {
    const match = route
      .request()
      .headers()
      .range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = match ? Number(match[1]) : 0;
    const end = match?.[2]
      ? Math.min(Number(match[2]), mp4.length - 1)
      : mp4.length - 1;
    await route.fulfill({
      status: match ? 206 : 200,
      contentType: 'video/mp4',
      headers: {
        'accept-ranges': 'bytes',
        ...(match
          ? { 'content-range': `bytes ${start}-${end}/${mp4.length}` }
          : {}),
      },
      body: mp4.subarray(start, end + 1),
    });
  });

  await page.route('**/v1/ingredients**', async (route: Route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('/review-requests')) {
      await route.fulfill({ json: { data: [] } });
      return;
    }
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

test.describe('Library video — detail panel preview', () => {
  test.setTimeout(90_000);

  test('shows the video frame instead of the placeholder poster', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await mockLibrary(page);
    await page.goto(`${brandPath(APP_ROUTES.LIBRARY.VIDEOS)}&view=grid`, {
      waitUntil: 'domcontentloaded',
    });

    const tile = page.getByTestId(`masonry-ingredient-${VIDEO_ID}`);
    await expect(tile).toBeVisible();
    // Click the media clear of the centered play/pause button.
    await tile.click({ position: { x: 50, y: 70 } });

    const panel = page.getByRole('complementary', { name: 'Asset details' });
    const player = panel.getByLabel('Video player');
    await expect(player).toBeVisible();
    await expect(player).toHaveClass(/opacity-100/);
    await expect(panel.getByAltText('Video thumbnail')).toHaveCount(0);
    await expect
      .poll(() => player.evaluate((el: HTMLVideoElement) => el.readyState))
      .toBeGreaterThanOrEqual(2);
  });
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    test(`keeps video playback and Library context in a bounded preview at ${viewport.width}`, async ({
      authenticatedPage: page,
    }) => {
      await page.setViewportSize(viewport);
      await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
      await mockLibrary(page);
      await page.goto(`${brandPath(APP_ROUTES.LIBRARY.VIDEOS)}&view=grid`, {
        waitUntil: 'domcontentloaded',
      });
      const tile = page.getByTestId(`masonry-ingredient-${VIDEO_ID}`);
      await tile.click({ position: { x: 50, y: 70 } });
      const open = page.getByTestId('library-open-preview');
      await expect(open).toBeVisible();
      const inspectorVideo = page.locator('[data-library-media-id] video');
      await expect
        .poll(() =>
          inspectorVideo.evaluate(
            (element: HTMLVideoElement) => element.readyState,
          ),
        )
        .toBeGreaterThanOrEqual(2);
      await inspectorVideo.evaluate((element: HTMLVideoElement) => {
        element.pause();
        element.currentTime = 0.4;
      });
      await expect
        .poll(() =>
          inspectorVideo.evaluate(
            (element: HTMLVideoElement) => element.currentTime,
          ),
        )
        .toBeGreaterThanOrEqual(0.35);
      await open.click();
      const dialog = page.getByRole('dialog', { name: 'Vertical reel' });
      await expect(dialog).toBeVisible();
      const bounds = await dialog.boundingBox();
      if (!bounds) throw new Error('Preview dialog has no bounds');
      expect(bounds.width).toBeLessThan(viewport.width);
      expect(bounds.height).toBeLessThan(viewport.height);
      const previewVideo = dialog.getByLabel('Vertical reel', { exact: true });
      await expect
        .poll(() =>
          previewVideo.evaluate(
            (element: HTMLVideoElement) => element.currentTime,
          ),
        )
        .toBeGreaterThanOrEqual(0.35);
      await expect(
        dialog.getByRole('button', { name: 'Share', exact: true }),
      ).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
      await expect(open).toBeFocused();
      await expect(tile).toBeVisible();
      await expect(
        page.locator(`[data-library-media-id="${VIDEO_ID}"]`),
      ).toBeVisible();
      await expect
        .poll(() =>
          inspectorVideo.evaluate(
            (element: HTMLVideoElement) => element.paused,
          ),
        )
        .toBe(true);

      // Exercise the menu separately from the preview's own Escape handling.
      await open.click();
      const more = dialog.getByRole('button', { name: 'More', exact: true });
      await more.click();
      const download = page.getByRole('menuitem', {
        name: 'Download original',
        exact: true,
      });
      await expect(download).toBeVisible();
      await expect(download).toBeEnabled();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu', { includeHidden: true })).toHaveCount(
        0,
      );
      await expect(more).toBeFocused();
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(open).toBeFocused();
    });
  }
});
