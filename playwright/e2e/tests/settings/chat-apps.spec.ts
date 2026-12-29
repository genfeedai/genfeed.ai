import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  IBotAccountLink,
  IBotAccountLinkCandidate,
  IBotAccountLinkChallenge,
} from '@genfeedai/contracts/interfaces';
import type { Page } from '@playwright/test';
import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { SettingsPage } from '../../pages/settings.page';
import { assertRouteRenders } from '../../utils/route-assertions';

/**
 * Connecting a chat account: from personal settings with a QR code, and from
 * the link a chat bot sends. All API calls are mocked.
 */
const CODE = 'ab'.repeat(24);
const LINK: IBotAccountLink = {
  id: 'link-1',
  organizationLabel: 'Acme Studio',
  platform: 'telegram' as IBotAccountLink['platform'],
  remoteLabel: '@sample_person',
  verifiedAt: '2026-12-20T10:00:00.000Z',
};
const X_ACCOUNT: IBotAccountLinkCandidate = {
  id: 'credential-x',
  organizationLabel: 'Acme Studio',
  platform: 'twitter' as IBotAccountLinkCandidate['platform'],
  remoteLabel: '@sample_brand',
};

/** Answer like the API: an account appears only after its code is confirmed. */
async function mockBotAccountLinks(page: Page) {
  const state = {
    connectableAccounts: [] as IBotAccountLinkCandidate[],
    hasChatAnswered: false,
    links: [] as IBotAccountLink[],
  };
  const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();

  await page.route(
    createPlaywrightMockApiRoutePattern('bot-account-links(?:[/?].*)?$'),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace(/\/$/, '');

      if (path.endsWith('/challenges/status')) {
        if (request.postDataJSON().code !== CODE) {
          await route.fulfill({
            json: { errors: [{ code: '404', status: '404' }] },
            status: 404,
          });
          return;
        }
        const challenge: IBotAccountLinkChallenge = {
          expiresAt,
          organizationLabel: LINK.organizationLabel,
          platform: LINK.platform,
          sender: state.hasChatAnswered
            ? { label: LINK.remoteLabel ?? '' }
            : null,
        };
        await route.fulfill({ json: challenge });
      } else if (path.endsWith('/challenges')) {
        await route.fulfill({
          json: {
            code: CODE,
            expiresAt,
            url: `https://t.me/sample_bot?start=${CODE}`,
          },
        });
      } else if (path.endsWith('/confirm')) {
        state.links = [LINK];
        await route.fulfill({ status: 204 });
      } else if (path.endsWith('/x-accounts')) {
        const { credentialId } = request.postDataJSON();
        const account = state.connectableAccounts.find(
          ({ id }) => id === credentialId,
        );
        if (!account) {
          await route.fulfill({
            json: { errors: [{ code: '404', status: '404' }] },
            status: 404,
          });
          return;
        }
        state.connectableAccounts = [];
        state.links = [{ ...LINK, ...account, id: 'link-x' }];
        await route.fulfill({ status: 204 });
      } else if (request.method() === 'DELETE') {
        state.links = [];
        await route.fulfill({ status: 204 });
      } else {
        await route.fulfill({
          json: {
            connectableAccounts: state.connectableAccounts,
            links: state.links,
            startablePlatforms: ['telegram'],
          },
        });
      }
    },
  );

  return state;
}

test.describe('Chat apps', () => {
  test.setTimeout(90_000);

  test('connects and disconnects a chat account from settings', async ({
    authenticatedPage: page,
  }) => {
    await mockActiveSubscription(page);
    const state = await mockBotAccountLinks(page);
    await new SettingsPage(page).goto();

    await page.getByRole('button', { exact: true, name: 'Connect' }).click();
    await expect(
      page.getByRole('img', { name: 'QR code that opens Genfeed in Telegram' }),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Open Telegram' }),
    ).toHaveAttribute('href', `https://t.me/sample_bot?start=${CODE}`);

    state.hasChatAnswered = true;
    await expect(
      page.getByText('Connect this account to Acme Studio?'),
    ).toBeVisible();
    expect(state.links).toEqual([]);

    await page.getByRole('button', { name: 'Connect account' }).click();
    const disconnect = page.getByRole('button', {
      name: 'Disconnect @sample_person',
    });
    await expect(disconnect).toBeVisible();

    await disconnect.click();
    await expect(
      page.getByRole('button', { exact: true, name: 'Connect' }),
    ).toBeVisible();
  });

  test('connects an X account the person signed in to, only on request', async ({
    authenticatedPage: page,
  }) => {
    await mockActiveSubscription(page);
    const state = await mockBotAccountLinks(page);
    state.connectableAccounts = [X_ACCOUNT];
    await new SettingsPage(page).goto();

    const connect = page.getByRole('button', {
      exact: true,
      name: 'Connect @sample_brand',
    });
    await expect(connect).toBeVisible();
    await expect(
      page.getByText(/start a private thread in Acme Studio/),
    ).toBeVisible();
    expect(state.links).toEqual([]);
    await connect.click();

    await expect(
      page.getByRole('button', { name: 'Disconnect @sample_brand' }),
    ).toBeVisible();
    await expect(connect).toBeHidden();
  });

  test('connects the chat account named by a link from the chat', async ({
    authenticatedPage: page,
  }) => {
    const state = await mockBotAccountLinks(page);
    state.hasChatAnswered = true;
    await assertRouteRenders(page, `${APP_ROUTES.OAUTH_CHAT}?code=${CODE}`);

    await expect(page.getByText('Is this your chat account?')).toBeVisible();
    await expect(page.getByText('@sample_person')).toBeVisible();
    expect(state.links).toEqual([]);

    await page.getByRole('button', { name: 'Connect account' }).click();
    await expect(page.getByText('Account connected')).toBeVisible();
  });

  test('says when a link no longer works', async ({
    authenticatedPage: page,
  }) => {
    await mockBotAccountLinks(page);
    await assertRouteRenders(
      page,
      `${APP_ROUTES.OAUTH_CHAT}?code=${'cd'.repeat(24)}`,
    );

    await expect(page.getByText('This link no longer works')).toBeVisible();
  });
});
