import { IngredientCategory } from '@genfeedai/contracts';
import {
  AdsPlatform,
  type MetaDraftDefaults,
  type MetaLibraryDraftInput,
  type MetaLibraryDraftResult,
} from '@genfeedai/contracts/interfaces';
import type { Page } from '@playwright/test';
import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import { mockLibraryData } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { attachPageScreenshot, mockAdsLogins } from '../../utils/ads-mocks';
import { brandPath } from '../../utils/app-chrome';
import { assertRouteLoads } from '../../utils/app-page-sweep';
import { expectNoErrorOverlay } from '../../utils/route-assertions';

const platform = AdsPlatform.META;
const IMAGE_URL = 'https://ads-demo.example.com/winter.svg';
const IMAGE = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800"><rect width="800" height="800" fill="#1e3a8a"/><circle cx="560" cy="270" r="170" fill="#fff" opacity=".28"/><text x="66" y="440" font-family="Helvetica,Arial" font-size="84" font-weight="700" fill="#fff">Winter coats</text></svg>`;

const DEFAULTS: MetaDraftDefaults = {
  country: 'MT',
  currency: 'EUR',
  minDailyBudget: 5,
  pixels: [
    {
      id: '1002003004',
      lastEventAt: '2026-01-14T09:30:00.000Z',
      name: 'Demo shop pixel',
    },
  ],
};

const RESULT: MetaLibraryDraftResult = {
  adIds: ['ad-1'],
  adSetId: 'adset-1',
  adsManagerUrl: 'https://adsmanager.facebook.com/adsmanager/manage/campaigns',
  campaignId: 'campaign-1',
  outcome: 'complete',
  requestId: 'request-1',
};

/** Opens the new-ad form and answers what it sends. */
async function openForm(
  page: Page,
  answer: (input: MetaLibraryDraftInput) => MetaLibraryDraftResult,
  defaults: MetaDraftDefaults = DEFAULTS,
): Promise<void> {
  await mockAdsLogins(page, [
    {
      adsCapability: 'ok',
      adsEditCapability: 'ok',
      id: 'facebook-login',
      isConnected: true,
      label: 'Demo Facebook',
      platform: 'facebook',
    },
  ]);
  await mockLibraryData(page);
  await page.route(IMAGE_URL, (route) =>
    route.fulfill({ body: IMAGE, contentType: 'image/svg+xml' }),
  );
  await page.route(
    createPlaywrightMockApiRoutePattern('ingredients\\?.*'),
    (route) =>
      route.fulfill({
        json: {
          data: [
            {
              attributes: {
                category: IngredientCategory.IMAGE,
                cdnUrl: IMAGE_URL,
                createdAt: '2026-01-15T10:00:00.000Z',
                ingredientUrl: IMAGE_URL,
                metadata: { label: 'Winter coats' },
                status: 'UPLOADED',
              },
              id: 'ingredient-image-1',
              type: 'ingredients',
            },
          ],
          meta: { page: 1, pageSize: 10, totalCount: 1 },
        },
      }),
  );
  await page.route(
    createPlaywrightMockApiRoutePattern('ads/.*'),
    async (route) => {
      const request = route.request();
      const { pathname } = new URL(request.url());
      if (request.method() === 'POST') {
        await route.fulfill({ json: answer(request.postDataJSON()) });
        return;
      }
      const answers: Record<string, unknown> = {
        accounts: [
          {
            currency: 'EUR',
            id: 'act_demo',
            name: 'Demo shop',
            platform,
            status: '1',
            timezone: 'Europe/Paris',
          },
        ],
        defaults,
      };
      await route.fulfill({
        json: answers[pathname.split('/').at(-1) ?? ''] ?? [],
      });
    },
  );

  await assertRouteLoads(page, brandPath('/ads/campaigns'));
  await page.getByRole('link', { name: 'New ad' }).click();
  await expect(page).toHaveURL(/\/ads\/create\?/);
}

async function pickImage(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Library image/i }).click();
  const library = page.getByRole('dialog');
  await library.getByRole('img', { name: 'Image' }).click();
  await library.getByRole('button', { name: /^Add/ }).click();
  await expect(library).toHaveCount(0);
}

test.describe('ads create @core', () => {
  test.use({ memberRole: 'admin', navigateOnSetup: false });

  test('creates a paused ad only after it is reviewed', async ({
    authenticatedPage: page,
  }, testInfo) => {
    const sent: MetaLibraryDraftInput[] = [];
    await openForm(page, (input) => {
      sent.push(input);
      return RESULT;
    });

    // Nothing is assumed for the person: an empty form is refused.
    const review = page.getByRole('button', { name: 'Review ad' });
    await review.click();
    await expect(page.getByText('Choose a category, or None')).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Campaigns' }).last(),
    ).toHaveAttribute('aria-current', 'page');
    await attachPageScreenshot(page, testInfo, 'ads-create-errors');

    await page.getByRole('radio', { name: /^Traffic/ }).click();
    await pickImage(page);

    await page.getByLabel(/^Name/).fill('Winter launch');
    await page.getByLabel(/^Headline\b/).fill('Winter coats are here');
    await page.getByLabel(/^Text/).fill('Warm all winter. Free delivery.');
    await page.getByLabel(/^Link/).fill('https://example.com/coats');
    await page.getByRole('combobox', { name: /Special ad category/ }).click();
    await page.getByRole('option', { exact: true, name: 'None' }).click();
    await page.getByLabel(/^Daily budget/).fill('12.5');
    await page.getByRole('button', { name: /^Countries/ }).click();
    await page
      .getByRole('combobox', { name: 'Search countries' })
      .fill('Franc');
    await page.getByRole('option', { name: 'France' }).click();
    await attachPageScreenshot(page, testInfo, 'ads-create-countries');
    await page.keyboard.press('Escape');
    await page.getByLabel(/^Name/).scrollIntoViewIfNeeded();
    await attachPageScreenshot(page, testInfo, 'ads-create');
    await review.scrollIntoViewIfNeeded();
    await attachPageScreenshot(page, testInfo, 'ads-create-delivery');

    await page.setViewportSize({ height: 844, width: 390 });
    await attachPageScreenshot(page, testInfo, 'ads-create-phone');
    await page.setViewportSize({ height: 720, width: 1280 });

    await review.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('€12.50 a day in total');
    await expect(dialog).toContainText('Malta and France');
    await attachPageScreenshot(page, testInfo, 'ads-create-review');
    expect(sent).toEqual([]);

    await dialog.getByRole('button', { name: 'Create paused ad' }).click();
    await expect(page.getByText('The ad is created and paused')).toBeVisible();
    await attachPageScreenshot(page, testInfo, 'ads-create-result');
    expect(sent).toEqual([
      {
        adAccountId: 'act_demo',
        assetIds: ['ingredient-image-1'],
        body: 'Warm all winter. Free delivery.',
        credentialId: 'facebook-login',
        delivery: {
          ageMax: 65,
          ageMin: 18,
          countries: expect.arrayContaining(['FR', 'MT']),
          dailyBudget: 12.5,
        },
        goal: 'TRAFFIC',
        headline: 'Winter coats are here',
        linkUrl: 'https://example.com/coats',
        name: 'Winter launch',
        requestId: expect.any(String),
        specialAdCategories: ['NONE'],
      },
    ]);
    await expectNoErrorOverlay(page);
  });

  test('lists every combination and creates them over several requests', async ({
    authenticatedPage: page,
  }, testInfo) => {
    let requests = 0;
    await openForm(page, (input) => {
      requests += 1;
      const adIds = Array.from({ length: requests * 2 }, (_, i) => `ad-${i}`);
      return input.extraHeadlines && requests < 2
        ? { ...RESULT, adIds, outcome: 'partial', step: 'time_limit' }
        : { ...RESULT, adIds };
    });
    await page.getByRole('radio', { name: /^Traffic/ }).click();
    await pickImage(page);
    await page.getByLabel(/^Name/).fill('Winter launch');
    await page.getByLabel(/^Headline\b/).fill('Winter coats are here');
    await page.getByRole('button', { name: 'Add headline' }).click();
    await page.getByLabel(/^Headline 2/).fill('Ready for the snow?');
    await page.getByLabel(/^Text/).fill('Warm all winter. Free delivery.');
    await page.getByRole('button', { name: 'Add text' }).click();
    await page.getByLabel(/^Text 2/).fill('New colours, same warm lining.');
    await page.getByLabel(/^Link/).fill('https://example.com/coats');
    await page.getByRole('combobox', { name: /Special ad category/ }).click();
    await page.getByRole('option', { exact: true, name: 'None' }).click();
    await page.getByLabel(/^Headline 2/).scrollIntoViewIfNeeded();
    await attachPageScreenshot(page, testInfo, 'ads-combinations');

    await page.getByRole('button', { name: 'Review ad' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('Winter launch (4)').scrollIntoViewIfNeeded();
    await attachPageScreenshot(page, testInfo, 'ads-combinations-review');
    expect(requests).toBe(0);

    await dialog.getByRole('button', { name: 'Create 4 paused ads' }).click();
    await expect(page.getByText('4 ads are created and paused')).toBeVisible();
    expect(requests).toBe(2);
    await expectNoErrorOverlay(page);
  });

  test('aims a sales ad at the purchases of the chosen pixel', async ({
    authenticatedPage: page,
  }, testInfo) => {
    const sent: MetaLibraryDraftInput[] = [];
    await openForm(
      page,
      (input) => {
        sent.push(input);
        return RESULT;
      },
      {
        ...DEFAULTS,
        pixels: [
          ...(DEFAULTS.pixels ?? []),
          { id: '5006007008', name: 'Old blog pixel' },
        ],
      },
    );
    await page.getByRole('radio', { name: /^Sales/ }).click();
    await pickImage(page);
    await page.getByLabel(/^Name/).fill('Winter launch');
    await page.getByLabel(/^Headline\b/).fill('Winter coats are here');
    await page.getByLabel(/^Text/).fill('Warm all winter. Free delivery.');
    await page.getByLabel(/^Link/).fill('https://example.com/coats');
    await page.getByRole('combobox', { name: /Special ad category/ }).click();
    await page.getByRole('option', { exact: true, name: 'None' }).click();

    const review = page.getByRole('button', { name: 'Review ad' });
    await review.click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    const pixel = page.getByRole('combobox', { name: /Tracking pixel/ });
    await pixel.click();
    await attachPageScreenshot(page, testInfo, 'ads-sales-several-pixels');
    await page.getByRole('option', { name: /Demo shop pixel/ }).click();
    await expect(page.getByText(/Last event of any kind/)).toBeVisible();
    await pixel.scrollIntoViewIfNeeded();
    await attachPageScreenshot(page, testInfo, 'ads-sales');
    await page.setViewportSize({ height: 844, width: 390 });
    await pixel.scrollIntoViewIfNeeded();
    await attachPageScreenshot(page, testInfo, 'ads-sales-phone');
    await page.setViewportSize({ height: 720, width: 1280 });

    await review.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Demo shop pixel (1002003004)');
    await attachPageScreenshot(page, testInfo, 'ads-sales-review');
    await dialog.getByRole('button', { name: 'Create paused ad' }).click();
    await expect(page.getByText('The ad is created and paused')).toBeVisible();
    expect(sent).toMatchObject([{ goal: 'SALES', pixelId: '1002003004' }]);
    await expectNoErrorOverlay(page);
  });

  test('explains why an ad account without a pixel cannot aim for sales', async ({
    authenticatedPage: page,
  }, testInfo) => {
    await openForm(page, () => RESULT, { ...DEFAULTS, pixels: [] });
    await page.getByRole('radio', { name: /^Sales/ }).click();
    await expect(page.getByText('This ad account has no pixel')).toBeVisible();
    await attachPageScreenshot(page, testInfo, 'ads-sales-no-pixel');
    await page.getByRole('button', { name: 'Review ad' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expectNoErrorOverlay(page);
  });
});
