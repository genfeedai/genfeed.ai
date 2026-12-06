import { brandPath, orgPath, pageIdentity } from '@e2e/utils/app-chrome';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page, Request } from '@playwright/test';
import {
  mockActiveSubscription,
  mockLibraryData,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { mockGenerationQuote } from '../../utils/generation-setup';
import { expectNoErrorOverlay } from '../../utils/route-assertions';

/**
 * Library, Prompts: the catalog's prompts as picture tiles. Use opens a prompt
 * in the Playground composer, ready to generate. Paid generation writes are
 * recorded and must stay empty: Use never generates.
 */

function isGenerationWrite(request: Request): boolean {
  if (request.method() === 'GET') return false;
  const { pathname } = new URL(request.url());
  return /\/v1\/(images|videos|audios|musics|avatars)(\/|$)/.test(pathname);
}

async function mountLibraryPrompts(
  page: Page,
  path: string = brandPath(APP_ROUTES.LIBRARY.PROMPTS),
): Promise<string[]> {
  const generationWrites: string[] = [];
  page.on('request', (request) => {
    if (isGenerationWrite(request))
      generationWrites.push(`${request.method()} ${request.url()}`);
  });
  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  await mockGenerationQuote(page);
  await mockLibraryData(page);
  await page.route('**/v1/studio-generate-drafts/current**', (route) =>
    route.fulfill({ json: { data: null } }),
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(path, {
    waitUntil: 'domcontentloaded',
  });
  return generationWrites;
}

test.describe('Library prompts', () => {
  test('lists the prompts as tiles under their own menu row and narrows by what they make', async ({
    authenticatedPage: page,
  }) => {
    test.setTimeout(120_000);
    const generationWrites = await mountLibraryPrompts(page);

    await expect(pageIdentity(page, 'Prompts')).toBeVisible();
    await expect(
      page
        .getByTestId('desktop-sidebar-rail')
        .getByRole('link', { name: 'Prompts', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Screen demo', level: 3 }),
    ).toBeVisible();

    await page.getByRole('button', { name: /^Filters/ }).click();
    const makes = page.getByRole('menuitem', { name: /^Makes/ });
    await makes.focus();
    await page.keyboard.press('ArrowRight');
    await page.getByRole('menuitemradio', { name: 'Image edit' }).click();

    await expect(
      page.getByRole('heading', { name: 'Enhance photo', level: 3 }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Screen demo', level: 3 }),
    ).toHaveCount(0);
    expect(generationWrites).toEqual([]);
    await expectNoErrorOverlay(page);
  });

  test('opens at the organization level with no brand selected', async ({
    authenticatedPage: page,
  }) => {
    test.setTimeout(120_000);
    const generationWrites = await mountLibraryPrompts(
      page,
      orgPath(APP_ROUTES.LIBRARY.PROMPTS),
    );

    await expect(pageIdentity(page, 'Prompts')).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Screen demo', level: 3 }),
    ).toBeVisible();
    await expect(page.getByText('This page wandered off')).toHaveCount(0);
    expect(generationWrites).toEqual([]);
    await expectNoErrorOverlay(page);
  });

  test('Use opens the prompt in the Playground composer without generating', async ({
    authenticatedPage: page,
  }) => {
    test.setTimeout(120_000);
    const generationWrites = await mountLibraryPrompts(page);

    const tile = page
      .getByTestId('library-prompt-tile')
      .filter({ hasText: 'Remove background' });
    await tile.hover();
    await tile.getByRole('button', { name: 'Use' }).click();

    await page.waitForURL(/\/playground/);
    await expect(
      page.getByTestId('studio-playground-prompt').getByRole('textbox'),
    ).toContainText(/background/i);
    // The link is consumed, so a reload restores the draft instead.
    await expect
      .poll(() => new URL(page.url()).searchParams.has('prompt'))
      .toBe(false);
    expect(generationWrites).toEqual([]);
    await expectNoErrorOverlay(page);
  });
});
