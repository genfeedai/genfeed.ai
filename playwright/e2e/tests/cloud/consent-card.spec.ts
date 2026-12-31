import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import { mockAgentSocketHandshake } from '../../utils/agent-socket';

/**
 * E2E Tests for the privacy choice card on the Cloud build
 * (`NEXT_PUBLIC_GENFEED_CLOUD=true`), the only build that shows it.
 */
const VIEWPORTS = [
  { height: 844, width: 390 },
  { height: 768, width: 1024 },
  { height: 900, width: 1440 },
  { height: 1080, width: 1920 },
];

function getConsentCard(page: Page): Locator {
  return page.getByRole('region', { name: 'Your privacy choice' });
}

async function expectClear(card: Locator, control: Locator): Promise<void> {
  await expect(control).toBeInViewport({ ratio: 1 });
  // The page can replace either element while it loads, so measure until both
  // are there and apart.
  await expect(async () => {
    const [cardBox, controlBox] = await Promise.all([
      card.boundingBox(),
      control.boundingBox(),
    ]);
    if (!(cardBox && controlBox)) {
      throw new Error('The card and the control must both be on screen.');
    }
    const isApart =
      cardBox.x + cardBox.width <= controlBox.x ||
      controlBox.x + controlBox.width <= cardBox.x ||
      cardBox.y + cardBox.height <= controlBox.y ||
      controlBox.y + controlBox.height <= cardBox.y;
    expect(
      isApart,
      `card ${JSON.stringify(cardBox)} covers control ${JSON.stringify(controlBox)}`,
    ).toBe(true);
  }).toPass({ timeout: 10_000 });
}

test.describe('Privacy choice card (Cloud)', () => {
  for (const viewport of VIEWPORTS) {
    test(`leaves the signed-out account buttons and message box usable at ${viewport.width}`, async ({
      unauthenticatedPage: page,
    }) => {
      await page.setViewportSize(viewport);
      await page.route('**/api/consent-region', (route) =>
        route.fulfill({ json: { isConsentRequired: true } }),
      );
      await page.goto(APP_ROUTES.LOGIN_START, {
        waitUntil: 'domcontentloaded',
      });

      const card = getConsentCard(page);
      await expect(card).toBeVisible();
      const account = page.getByTestId('app-protected-topbar-trailing');
      await expectClear(
        card,
        account.getByRole('link', { name: 'Create account' }),
      );
      await expectClear(card, account.getByRole('link', { name: 'Sign in' }));

      const messageBox = page.getByRole('textbox');
      await messageBox.fill('Make a reel');
      await messageBox.press('Enter');
      await expect(page.locator('[data-message-role=user]')).toBeVisible();
      await expectClear(card, messageBox);

      await account.getByRole('link', { name: 'Sign in' }).click();
      await expect(page).toHaveURL(/\/login\?callbackUrl=/);
    });

    test(`leaves the signed-in menus and message box usable at ${viewport.width}`, async ({
      authenticatedPage: page,
    }) => {
      await page.setViewportSize(viewport);
      await page.route('**/api/consent-region', (route) =>
        route.fulfill({ json: { isConsentRequired: true } }),
      );
      await mockAgentSocketHandshake(page);
      await page.goto('/test-org/~/agent', { waitUntil: 'domcontentloaded' });

      const card = getConsentCard(page);
      await expect(card).toBeVisible();
      await expectClear(
        card,
        page.getByRole('textbox', { name: 'Conversation prompt' }),
      );
      const controls =
        viewport.width < 768
          ? [page.getByRole('button', { name: 'Open navigation' })]
          : [
              page.getByTestId('app-sidebar'),
              page.getByRole('button', { name: 'Open account menu' }),
            ];
      for (const control of controls) {
        await expectClear(card, control);
      }
    });
  }
});
