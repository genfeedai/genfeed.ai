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
              mediaDelivery: {
                expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
                id: VIDEO_ID,
                purpose: 'preview',
                state: 'READY',
                thumbnailUrl: null,
                url: `https://cdn.genfeed.ai/mock/${VIDEO_ID}.mp4?sig=1`,
              },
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

    const tile = page.locator('[data-masonry-item]').first();
    await expect(tile).toBeVisible();
    // The tile's centre is the video, which shows a round sound button on
    // hover, and the corners hold the selection and action controls. A click
    // a quarter of the way down the video opens the asset.
    const box = await tile.boundingBox();
    if (!box) throw new Error('The video tile has no box.');
    await tile.click({
      position: { x: box.width / 2, y: box.height * 0.25 },
    });

    const panel = page.getByRole('complementary', { name: 'Asset details' });
    const player = panel.getByLabel('Video player');
    await expect(player).toBeVisible();
    await expect(player).toHaveClass(/opacity-100/);
    await expect(panel.getByAltText('Video thumbnail')).toHaveCount(0);
    await expect
      .poll(() => player.evaluate((el: HTMLVideoElement) => el.readyState))
      .toBeGreaterThanOrEqual(2);
  });
});
