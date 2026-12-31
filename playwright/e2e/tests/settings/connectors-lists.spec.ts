import { getSettingsLandingPath } from '@genfeedai/contracts/constants';
import type { IByokProviderStatus } from '@genfeedai/contracts/interfaces';
import type { Route } from '@playwright/test';
import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { SettingsPage } from '../../pages/settings.page';
import { orgPath } from '../../utils/app-chrome';

/**
 * The Settings modal's connection lists: things you can add (agents, providers) are
 * bordered lists, records (webhook endpoints) are tables, and a row opens a
 * page in place of its list, named in the modal's breadcrumb. Nothing opens
 * on top of the modal.
 *
 * CRITICAL: All tests use mocked API responses.
 */
const AGENTS_ROUTE = orgPath(
  getSettingsLandingPath('organization/agent-connections'),
);
const PROVIDERS_ROUTE = orgPath(
  getSettingsLandingPath('organization/integrations'),
);
const WEBHOOKS_ROUTE = orgPath(getSettingsLandingPath('organization/webhooks'));

test.describe('Connection lists', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
  });

  test('Agents is a bordered list and a row opens its steps in place', async ({
    authenticatedPage,
  }) => {
    const settingsPage = new SettingsPage(authenticatedPage);
    await settingsPage.open(AGENTS_ROUTE);

    const list = authenticatedPage.getByTestId('connectors-agent-list');
    await expect(list).toBeVisible();
    await expect(settingsPage.modalPage.getByRole('table')).toHaveCount(0);

    // Every logo is the same size and centered on its title and description.
    const rows = await list.getByRole('button').evaluateAll((buttons) =>
      buttons.map((button) => {
        const [logo, text] = [...(button.firstElementChild?.children ?? [])];
        const logoBox = logo.getBoundingClientRect();
        const textBox = text.getBoundingClientRect();
        return {
          height: logoBox.height,
          offset: Math.abs(
            logoBox.y + logoBox.height / 2 - (textBox.y + textBox.height / 2),
          ),
          width: logoBox.width,
        };
      }),
    );
    expect(rows).toHaveLength(6);
    for (const row of rows) {
      expect(row.offset).toBeLessThanOrEqual(1);
      expect([row.width, row.height]).toEqual([32, 32]);
    }

    await list.getByRole('button', { name: 'Codex' }).click();

    await expect(authenticatedPage).toHaveURL(/client=codex/);
    await expect(list).toHaveCount(0);
    await expect(
      authenticatedPage.getByTestId('settings-modal-trail').getByText('Codex'),
    ).toBeVisible();
    await expect(authenticatedPage.getByRole('dialog')).toHaveCount(1);

    // On a narrow phone the crumbs shorten instead of running under Close.
    const viewport = authenticatedPage.viewportSize();
    await authenticatedPage.setViewportSize({ width: 320, height: 640 });
    const header = authenticatedPage.getByTestId('settings-modal-header');
    const lastCrumb = await header.getByRole('listitem').last().boundingBox();
    const close = await header
      .getByRole('button', { name: 'Close' })
      .boundingBox();
    expect((lastCrumb?.x ?? 0) + (lastCrumb?.width ?? 0)).toBeLessThanOrEqual(
      close?.x ?? 0,
    );
    expect(lastCrumb?.width ?? 0).toBeGreaterThan(16);
    if (viewport) await authenticatedPage.setViewportSize(viewport);

    await authenticatedPage
      .getByTestId('settings-modal-trail')
      .getByRole('button', { name: 'Agent connections' })
      .click();
    await expect(
      authenticatedPage.getByTestId('connectors-agent-list'),
    ).toBeVisible();
  });

  test('Integrations is a bordered list and Add key opens the form in place', async ({
    authenticatedPage,
  }) => {
    const statuses: IByokProviderStatus[] = [
      {
        docsUrl: 'https://platform.openai.com/api-keys',
        description: 'GPT models',
        hasKey: false,
        isEnabled: false,
        label: 'OpenAI',
        maskedKey: null,
        provider: 'openai',
        requiresSecret: false,
      },
      {
        docsUrl: 'https://replicate.com/account/api-tokens',
        description: 'Open models',
        hasKey: true,
        isEnabled: true,
        label: 'Replicate',
        maskedKey: 'r8_****1234',
        provider: 'replicate',
        requiresSecret: false,
      },
    ];
    await authenticatedPage.route(
      createPlaywrightMockApiRoutePattern('organizations/[^/]+/settings/byok'),
      async (route: Route) => {
        if (route.request().method() !== 'GET') {
          await route.fallback();
          return;
        }
        await route.fulfill({
          body: JSON.stringify(statuses),
          contentType: 'application/json',
          status: 200,
        });
      },
    );

    const settingsPage = new SettingsPage(authenticatedPage);
    await settingsPage.open(PROVIDERS_ROUTE);

    const list = authenticatedPage.getByTestId('integrations-list');
    await expect(list).toBeVisible();
    await expect(
      list.getByTestId('provider-replicate').getByText('r8_****1234'),
    ).toBeVisible();

    await list.getByRole('button', { name: 'Add OpenAI key' }).click();

    await expect(
      authenticatedPage.getByRole('region', { name: 'Add OpenAI key' }),
    ).toBeVisible();
    await expect(authenticatedPage.getByRole('dialog')).toHaveCount(1);
  });

  test('Webhooks is a table and its row opens the edit page in place', async ({
    authenticatedPage,
  }) => {
    const settingsPage = new SettingsPage(authenticatedPage);
    await settingsPage.open(WEBHOOKS_ROUTE);

    const table = settingsPage.modalPage.getByRole('table', {
      name: 'Endpoints',
    });
    await expect(table).toBeVisible();

    await table.getByRole('row').nth(1).click();

    const page = authenticatedPage.getByTestId('webhook-edit-page');
    await expect(page).toBeVisible();
    await expect(page.getByText('Releases', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save' })).toBeVisible();
    await expect(table).toHaveCount(0);
    await expect(authenticatedPage.getByRole('dialog')).toHaveCount(1);
  });
});
