import path from 'node:path';
import { brandPath } from '@e2e/utils/app-chrome';
import { IngredientCategory } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { expectNoErrorOverlay } from '../../utils/route-assertions';

/**
 * Captions on a selected Library video: they are written down first, then a
 * copy of the video is made with them on the picture. Every endpoint is
 * mocked; nothing is transcribed or rendered.
 *
 * @module library-video-captions.spec
 */

const VIDEO_ID = 'captions-original-e2e';
const COPY_ID = 'captions-copy-e2e';
const CAPTION_ID = 'cm00000000000000captione2e';
const NOW = '2026-12-31T10:00:00.000Z';
const VIDEO_FIXTURE = path.join(
  process.cwd(),
  'playwright/e2e/fixtures/media/studio-clip.mp4',
);

function video(id: string, label: string) {
  return {
    attributes: {
      brandId: 'brand-1',
      category: IngredientCategory.VIDEO,
      cdnUrl: `https://cdn.genfeed.ai/mock/${id}.mp4`,
      createdAt: NOW,
      height: 1280,
      metadata: { duration: 15, height: 1280, label, width: 720 },
      metadataLabel: label,
      organizationId: 'mock-org-id-e2e-test',
      scope: 'USER',
      status: 'GENERATED',
      width: 720,
    },
    id,
    type: 'ingredients',
  };
}

const VIDEOS = [
  video(VIDEO_ID, 'Morning routine'),
  video(COPY_ID, 'Morning routine, captioned'),
];

test.describe('Library video — Captions', () => {
  test('writes captions and makes a copy with them on the picture', async ({
    authenticatedPage: page,
  }, testInfo) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ height: 960, width: 1440 });
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    const caption = {
      attributes: {
        content: '1\n00:00:00,000 --> 00:00:03,000\nI get up at six.',
        createdAt: NOW,
        format: 'srt',
        language: 'en',
      },
      id: CAPTION_ID,
      type: 'captions',
    };
    let hasCaption = false;
    const burned: string[] = [];

    await page.route('**/cdn.genfeed.ai/mock/**', (route) =>
      route.fulfill({ contentType: 'video/mp4', path: VIDEO_FIXTURE }),
    );
    await page.route('**/v1/ingredients**', async (route) => {
      const url = new URL(route.request().url());
      if (
        route.request().method() !== 'GET' ||
        !/\/ingredients(\/batch)?$/.test(url.pathname)
      ) {
        await route.fallback();
        return;
      }
      const query = decodeURIComponent(url.search);
      const asked = VIDEOS.filter(({ id }) => query.includes(id));
      const data = asked.length > 0 ? asked : VIDEOS;
      await route.fulfill({
        json: {
          data,
          meta: { page: 1, pageSize: 100, totalCount: data.length },
        },
      });
    });
    await page.route('**/v1/captions', async (route) => {
      if (route.request().method() !== 'POST') {
        await route.fallback();
        return;
      }
      hasCaption = true;
      await route.fulfill({ json: { data: caption } });
    });
    await page.route(`**/v1/videos/${VIDEO_ID}/captions**`, async (route) => {
      if (route.request().method() === 'POST') {
        burned.push(route.request().postData() ?? '');
        await route.fulfill({ json: { data: VIDEOS[1] } });
        return;
      }
      await route.fulfill({ json: { data: hasCaption ? [caption] : [] } });
    });

    await page.goto(
      `${brandPath(APP_ROUTES.LIBRARY.VIDEOS)}&view=grid&selected=${VIDEO_ID}`,
      { waitUntil: 'domcontentloaded' },
    );
    await page
      .getByLabel('Asset details')
      .getByTestId('header-embedded-actions')
      .getByRole('button', { name: 'More' })
      .click();
    const transform = page.getByRole('menuitem', {
      exact: true,
      name: 'Transform',
    });
    await transform.focus();
    await transform.press('ArrowRight');
    const addCaptions = page.getByRole('menuitem', {
      exact: true,
      name: 'Add captions',
    });
    await expect(addCaptions).toBeVisible();
    await testInfo.attach('captions-menu', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await addCaptions.click();

    const dialog = page.getByRole('dialog', { name: 'Add captions' });
    await dialog.getByRole('button', { name: 'Generate Caption' }).click();
    await expect(dialog.getByText(/I get up at six\./)).toBeVisible();
    await testInfo.attach('captions-dialog', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await dialog.getByRole('button', { name: 'Generate Video' }).click();

    await expect
      .poll(() => burned.some((body) => body.includes(CAPTION_ID)))
      .toBe(true);
    await expect(dialog).toHaveCount(0);
    await expect(
      page
        .getByRole('complementary', { name: 'Side Panel' })
        .getByRole('tab', { name: 'Morning routine, captioned' }),
    ).toHaveAttribute('aria-selected', 'true');
    await expectNoErrorOverlay(page);
  });
});
