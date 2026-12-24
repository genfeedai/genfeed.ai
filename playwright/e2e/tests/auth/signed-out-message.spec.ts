import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { BrowserContext, Page } from '@playwright/test';
import {
  createAuthenticatedPage,
  expect,
  simulateSessionExpiry,
  test,
} from '../../fixtures/auth.fixture';
import { mockAgentSocketHandshake } from '../../utils/agent-socket';
import { setupApiMocks } from '../../utils/api-interceptor';
import { setupStrictNetworkGuard } from '../../utils/network-guard';

/**
 * E2E Tests for the message a visitor types before signing in. A magic link
 * opens in its own tab, so the message has to survive other tabs of the same
 * browser without reaching whoever signs in there.
 */
const FLOWS = [
  { linkName: 'Sign in', route: APP_ROUTES.LOGIN },
  { linkName: 'Create account', route: APP_ROUTES.SIGN_UP },
];

async function openSignedIn(
  context: BrowserContext,
  path: string,
): Promise<Page> {
  const page = await context.newPage();
  await setupStrictNetworkGuard(page);
  await mockAgentSocketHandshake(page);
  return createAuthenticatedPage(page, context, {}, path);
}

test.describe('Signed-out message', () => {
  for (const { linkName, route } of FLOWS) {
    test(`waits for its own link when another tab opens ${route}`, async ({
      context,
      unauthenticatedPage: page,
    }) => {
      await page.goto(APP_ROUTES.LOGIN_START, {
        waitUntil: 'domcontentloaded',
      });
      const messageBox = page.getByRole('textbox');
      // The box ignores Enter until the page has hydrated.
      await expect(async () => {
        await messageBox.fill('Make a reel');
        await messageBox.press('Enter');
        await expect(
          page.locator('[data-message-role=user]', { hasText: 'Make a reel' }),
        ).toBeVisible({ timeout: 1_000 });
      }).toPass();
      await page
        .getByTestId('app-protected-topbar-trailing')
        .getByRole('link', { name: linkName })
        .click();
      await expect(page).toHaveURL(/callbackUrl=/);
      const link = new URL(page.url()).searchParams.get('callbackUrl') ?? '';

      const otherTab = await context.newPage();
      await setupStrictNetworkGuard(otherTab);
      await setupApiMocks(otherTab);
      await simulateSessionExpiry(otherTab);
      await otherTab.goto(route);
      await expect(
        otherTab.getByRole('link', { name: /email/i }).first(),
      ).toBeVisible();

      const otherVisitor = await openSignedIn(context, '/agent/new');
      const prompt = { name: 'Conversation prompt' };
      await expect(otherVisitor.getByRole('textbox', prompt)).toBeVisible();
      await expect(otherVisitor.getByRole('textbox', prompt)).toHaveText('');

      const linkTab = await openSignedIn(context, link);
      await expect(linkTab.getByRole('textbox', prompt)).toHaveText(
        'Make a reel',
      );
    });
  }
});
