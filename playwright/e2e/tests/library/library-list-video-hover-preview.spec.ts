import path from 'node:path';
import { brandPath } from '@e2e/utils/app-chrome';
import { IngredientCategory } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page, Route } from '@playwright/test';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';

/**
 * The Library list view. A video row's thumbnail is a 40px still frame, so
 * hovering it must play the video in a larger card while the pointer is there.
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
});
