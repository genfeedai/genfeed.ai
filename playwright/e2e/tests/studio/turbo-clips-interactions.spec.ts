import type { Page } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import {
  assertRouteRenders,
  expectNoErrorOverlay,
} from '../../utils/route-assertions';

const CLIPPER_ROUTE = '/test-org/brand-1/clipper';
const CLIPPER_PROJECT_ID = '000000000000000000009876';
const SOURCE_UPLOAD_URL =
  'https://genfeed-e2e-uploads.s3.us-west-1.amazonaws.com/podcast.mp4';
const SOURCE_FILE = {
  buffer: Buffer.from('fixture-video'),
  mimeType: 'video/mp4',
  name: 'podcast.mp4',
};

async function openSourceImport(page: Page): Promise<void> {
  await assertRouteRenders(page, CLIPPER_ROUTE);
  await expect(page.getByLabel(/audio or video file/i)).toBeVisible();
}

test.describe('Studio clip source import — deep interactions', () => {
  test.setTimeout(90_000);

  test('renders the import form without creating a draft', async ({
    authenticatedPage: page,
  }) => {
    const draftRequests: string[] = [];
    await page.route('**/clipper-projects/drafts', async (route) => {
      draftRequests.push(route.request().method());
      await route.fulfill({
        json: { message: 'Unexpected draft creation' },
        status: 409,
      });
    });
    await openSourceImport(page);
    await expect(page).toHaveURL(new RegExp(`${CLIPPER_ROUTE}$`));
    await expect(
      page.getByRole('heading', { name: /what should clipper cut/i }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /import & transcribe/i }),
    ).toBeDisabled();
    await expect(page.locator('#max-clips')).toHaveCount(0);
    await expect(page.locator('#min-virality')).toHaveCount(0);
    expect(draftRequests).toEqual([]);
    await expectNoErrorOverlay(page);
  });

  test('requires a source file and offers no link input', async ({
    authenticatedPage: page,
  }) => {
    await openSourceImport(page);
    const submit = page.getByRole('button', { name: /import & transcribe/i });
    const source = page.getByLabel(/audio or video file/i);
    await source.setInputFiles(SOURCE_FILE);
    await expect(submit).toBeEnabled();
    await source.setInputFiles([]);
    await expect(submit).toBeDisabled();
    await expect(page.getByLabel(/youtube url/i)).toHaveCount(0);
    await expectNoErrorOverlay(page);
  });

  test('uploads one source and enters the persisted project route', async ({
    authenticatedPage: page,
  }) => {
    const requests: Record<string, unknown>[] = [];
    const generationRequests: string[] = [];
    await page.route('**/clipper-projects/from-upload', async (route) => {
      requests.push(route.request().postDataJSON());
      await route.fulfill({
        json: {
          expiresIn: 900,
          ingredientId: 'ingredient-upload-1',
          projectId: CLIPPER_PROJECT_ID,
          publicUrl: 'https://cdn.genfeed.ai/uploads/podcast.mp4',
          uploadUrl: SOURCE_UPLOAD_URL,
        },
        status: 201,
      });
    });
    await page.route(SOURCE_UPLOAD_URL, (route) =>
      route.fulfill({
        headers: { 'Access-Control-Allow-Origin': '*' },
        status: 200,
      }),
    );
    await page.route('**/clipper-projects/*/source/finalize', (route) =>
      route.fulfill({
        json: { projectId: CLIPPER_PROJECT_ID, status: 'analyzing' },
        status: 202,
      }),
    );
    await page.route('**/clipper-projects/*/generate', async (route) => {
      generationRequests.push(route.request().url());
      await route.fulfill({
        json: { message: 'Generation is outside source import' },
        status: 409,
      });
    });
    await page.route(`**/clipper-projects/${CLIPPER_PROJECT_ID}`, (route) =>
      route.fulfill({
        json: {
          data: {
            id: CLIPPER_PROJECT_ID,
            type: 'clipper-projects',
            attributes: { status: 'analyzing' },
          },
        },
      }),
    );
    await page.route(
      `**/clipper-projects/${CLIPPER_PROJECT_ID}/highlights`,
      (route) =>
        route.fulfill({
          json: {
            projectId: CLIPPER_PROJECT_ID,
            highlights: [],
            status: 'analyzing',
          },
        }),
    );
    await page.route(
      `**/clipper-projects/${CLIPPER_PROJECT_ID}/hook-approval`,
      (route) =>
        route.fulfill({
          json: { attempt: 0, remainingClipCount: 0, state: 'not_required' },
        }),
    );
    await openSourceImport(page);
    await page.getByLabel(/audio or video file/i).setInputFiles(SOURCE_FILE);
    await page.getByRole('button', { name: /import & transcribe/i }).click();
    await expect(page).toHaveURL(
      new RegExp(`${CLIPPER_ROUTE}/${CLIPPER_PROJECT_ID}$`),
    );
    await expect(
      page
        .getByRole('status')
        .filter({ hasText: /transcribing and analyzing this source/i }),
    ).toBeVisible();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      filename: 'podcast.mp4',
      flow: 'review',
      brandId: 'brand-1',
      language: 'en',
    });
    expect(requests[0]).not.toHaveProperty('avatarId');
    expect(requests[0]).not.toHaveProperty('voiceId');
    expect(generationRequests).toEqual([]);
    await expectNoErrorOverlay(page);
  });
});
