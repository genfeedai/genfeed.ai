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
  test.describe('before the code of the page arrives', () => {
    // The page starts in UTC and moves to the visitor's zone, which can make
    // React draw it again.
    test.use({ timezoneId: 'America/New_York' });

    test('keeps the words and sends a double tap once', async ({
      unauthenticatedPage: page,
    }) => {
      const { promise: codeArrives, resolve: deliverCode } =
        Promise.withResolvers<void>();
      await page.route('**/_next/static/chunks/**/*.js*', async (route) => {
        await codeArrives;
        await route.continue();
      });
      await page.goto(APP_ROUTES.LOGIN_START, { waitUntil: 'commit' });

      const send = page.getByRole('button', { name: 'Send message' });
      await expect(send).toBeDisabled();
      await page.getByRole('textbox').pressSequentially('Make a reel');
      await send.dblclick();
      await expect(send).toHaveAttribute('aria-busy', 'true');
      await expect(page.getByRole('textbox')).toHaveValue('Make a reel');

      deliverCode();
      const sent = page.locator('[data-message-role=user]');
      await expect(sent).toContainText('Make a reel');
      await expect(page.locator('[contenteditable=true]')).toHaveText('');
      await expect(sent).toHaveCount(1);
    });
  });

  for (const { idea, name, route } of [
    {
      idea: 'Animate a still photo',
      name: 'Library',
      route: APP_ROUTES.LOGIN_START_EXAMPLES.LIBRARY,
    },
    {
      idea: 'Plan a week of posts',
      name: 'Calendar',
      route: APP_ROUTES.LOGIN_START_EXAMPLES.CALENDAR,
    },
    {
      idea: 'When should I post?',
      name: 'Analytics',
      route: APP_ROUTES.LOGIN_START_EXAMPLES.ANALYTICS,
    },
  ]) {
    test(`keeps a suggestion picked on the ${name} examples`, async ({
      unauthenticatedPage: page,
    }) => {
      await page.goto(APP_ROUTES.LOGIN_START);
      await page
        .getByTestId('app-sidebar')
        .getByRole('link', { exact: true, name })
        .click();
      await expect(page).toHaveURL(new RegExp(`${route}$`));
      await expect(
        page.getByRole('heading', { exact: true, name }),
      ).toBeVisible();

      await page.getByRole('button', { name: idea }).click();
      await expect(page).toHaveURL(new RegExp(`${APP_ROUTES.LOGIN_START}$`));
      await expect(page.locator('[data-message-role=user]')).toContainText(
        idea,
      );
      await expect(
        page.getByRole('link', { name: 'Sign in and buy credits' }),
      ).toHaveAttribute('href', /kept/);
    });
  }

  for (const { linkName, route } of FLOWS) {
    test(`waits for its own link when another tab opens ${route}`, async ({
      context,
      unauthenticatedPage: page,
    }) => {
      await page.goto(APP_ROUTES.LOGIN_START, {
        waitUntil: 'domcontentloaded',
      });
      // Enter counts from the first paint, so it is pressed once.
      await page.getByRole('textbox').pressSequentially('Make a reel');
      await page.keyboard.press('Enter');
      await expect(page.locator('[data-message-role=user]')).toContainText(
        'Make a reel',
      );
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
