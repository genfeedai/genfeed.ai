import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { expect, test } from '../../fixtures/auth.fixture';
import { assertRouteRenders, tryClick } from '../../utils/route-assertions';

/**
 * OAuth Route Coverage
 *
 * Direct-render checks for the OAuth entry points: the CLI device-link flow
 * (/oauth/cli) and the per-platform OAuth handler (/oauth/[platform], here
 * exercised via /oauth/tiktok). Both require an authenticated session.
 */

test.describe('OAuth Routes', () => {
  test.setTimeout(60_000);

  const routes = ['/oauth/cli', '/oauth/tiktok'];

  for (const route of routes) {
    test(`renders ${route}`, async ({ authenticatedPage }) => {
      await assertRouteRenders(authenticatedPage, route);
    });
  }

  test('oauth cli stays interactive', async ({ authenticatedPage }) => {
    await assertRouteRenders(authenticatedPage, `${APP_ROUTES.OAUTH}/cli`);
    await tryClick(authenticatedPage, 'button');
    await expect(authenticatedPage.locator('body')).toBeVisible();
  });

  test('oauth cli names the requesting app in the consent layout', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(
      authenticatedPage,
      `${APP_ROUTES.OAUTH}/cli?desktop=1&return_to=genfeedai-desktop://auth&code_challenge=e2e&code_challenge_method=S256&state=e2e`,
    );
    await expect(
      authenticatedPage.getByRole('heading', { name: 'Genfeed Desktop' }),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Returns to genfeedai-desktop://auth'),
    ).toBeVisible();
  });

  test('oauth consent shows the workflow access a client asks for', async ({
    authenticatedPage,
  }) => {
    const query = new URLSearchParams({
      client_id: 'e2e',
      client_name: 'Claude Code',
      code_challenge: 'e2e',
      code_challenge_method: 'S256',
      redirect_uri: 'http://localhost:9999/callback',
      resource: 'https://mcp.genfeed.ai/mcp',
      scope: 'posts:read posts:draft workflows:read workflows:write',
    });
    await assertRouteRenders(
      authenticatedPage,
      `${APP_ROUTES.OAUTH_CONSENT}?${query.toString()}`,
    );
    const tiles = authenticatedPage.getByRole('listitem');
    const workflows = tiles.filter({ hasText: 'Workflows' });
    await expect(workflows).toBeVisible();
    await expect(workflows).not.toHaveAttribute('aria-disabled', 'true');
    await expect(tiles.filter({ hasText: 'Ads' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  test('oauth platform stays interactive', async ({ authenticatedPage }) => {
    await assertRouteRenders(authenticatedPage, `${APP_ROUTES.OAUTH}/tiktok`);
    await tryClick(authenticatedPage, 'button');
    await expect(authenticatedPage.locator('body')).toBeVisible();
  });
});
