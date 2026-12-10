import {
  APP_ROUTES,
  getConnectorsLandingPath,
  SETTINGS_MODAL_PARAM,
} from '@genfeedai/contracts/constants';
import type { IByokProviderStatus } from '@genfeedai/contracts/interfaces';
import type { Page, Route } from '@playwright/test';
import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { SettingsPage } from '../../pages/settings.page';
import { generateMockOrganizationSettings } from '../../utils/api-interceptor';
import { orgPath } from '../../utils/app-chrome';

function wrapOrganizationSettings(
  attributes: Record<string, unknown>,
  id: string,
) {
  return {
    data: {
      attributes,
      id,
      type: 'organization-settings',
    },
  };
}

/**
 * "All organizations" scope in the Settings and Connectors modals (#12762):
 * offered only to members of more than one organization, fans out one normal
 * `/organizations/:organizationId/settings` request per organization, marks
 * differing fields with a Mixed badge, confirms with "Apply to N organizations"
 * listing their names before writing, and reports per-organization failures
 * afterwards.
 *
 * CRITICAL: All tests use mocked API responses.
 */
const SETTINGS_ROUTE = `${orgPath(APP_ROUTES.WORKSPACE.OVERVIEW)}?${SETTINGS_MODAL_PARAM}=organization%2Fgeneral`;
const PROVIDERS_ROUTE = orgPath(getConnectorsLandingPath('providers'));

const FIRST_ORG = {
  brand: { id: 'brand-1', label: 'Brand 1' },
  id: 'mock-org-id-e2e-test',
  isActive: true,
  isOwner: true,
  label: 'Test Organization',
  slug: 'test-org',
};

const SECOND_ORG = {
  brand: { id: 'brand-2', label: 'Brand 2' },
  id: 'mock-org-id-second',
  isActive: false,
  isOwner: false,
  label: 'Second Studio',
  slug: 'second-studio',
};

async function mockMultiOrgMembership(page: Page): Promise<void> {
  await page.route(
    createPlaywrightMockApiRoutePattern('organizations'),
    async (route: Route) => {
      const url = route.request().url();
      if (route.request().method() === 'GET' && url.includes('mine=true')) {
        await route.fulfill({
          body: JSON.stringify([FIRST_ORG, SECOND_ORG]),
          contentType: 'application/json',
          status: 200,
        });
        return;
      }
      await route.fallback();
    },
  );
}

test.describe('Settings and Connectors modals: All organizations scope (#12762)', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
  });

  test('does not offer All organizations to a member of a single organization', async ({
    authenticatedPage,
  }) => {
    const settingsPage = new SettingsPage(authenticatedPage);
    await settingsPage.open(SETTINGS_ROUTE);

    const modalControls = authenticatedPage.getByTestId(
      'settings-modal-controls',
    );
    await modalControls.getByTestId('organization-switcher-trigger').click();

    await expect(
      authenticatedPage.getByText('Test Organization', { exact: true }).first(),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('option', { name: 'All organizations' }),
    ).toHaveCount(0);
  });

  test('Settings modal: shows Mixed badge, confirms with org names, fans out writes, and reports 403 per org', async ({
    authenticatedPage,
  }) => {
    await mockMultiOrgMembership(authenticatedPage);

    const readOrgIds: string[] = [];
    const patchedOrgIds: string[] = [];
    const orgSettings: Record<string, Record<string, unknown>> = {
      [FIRST_ORG.id]: {
        ...generateMockOrganizationSettings(),
        defaultLocale: 'en',
        id: 'settings-first',
        organizationId: FIRST_ORG.id,
      },
      [SECOND_ORG.id]: {
        ...generateMockOrganizationSettings(),
        defaultLocale: 'fr',
        id: 'settings-second',
        organizationId: SECOND_ORG.id,
      },
    };

    await authenticatedPage.route(
      /\/organizations\/([^/]+)\/settings(?:\?|$)/,
      async (route: Route) => {
        const match = route
          .request()
          .url()
          .match(/\/organizations\/([^/]+)\/settings/);
        const orgId = match?.[1] ?? '';
        const method = route.request().method();

        if (method === 'GET' && orgSettings[orgId]) {
          readOrgIds.push(orgId);
          await route.fulfill({
            body: JSON.stringify(
              wrapOrganizationSettings(
                orgSettings[orgId],
                String(orgSettings[orgId].id),
              ),
            ),
            contentType: 'application/json',
            status: 200,
          });
          return;
        }

        if (method === 'PATCH' && orgSettings[orgId]) {
          patchedOrgIds.push(orgId);
          if (orgId === SECOND_ORG.id) {
            await route.fulfill({
              body: JSON.stringify({
                errors: [
                  {
                    detail: 'Required roles: owner, admin. Your role: user',
                    status: '403',
                    title: 'Roles - Forbidden',
                  },
                ],
              }),
              contentType: 'application/json',
              status: 403,
            });
            return;
          }

          orgSettings[orgId] = {
            ...orgSettings[orgId],
            defaultLocale: 'de',
          };
          await route.fulfill({
            body: JSON.stringify(
              wrapOrganizationSettings(
                orgSettings[orgId],
                String(orgSettings[orgId].id),
              ),
            ),
            contentType: 'application/json',
            status: 200,
          });
          return;
        }

        await route.fallback();
      },
    );

    const settingsPage = new SettingsPage(authenticatedPage);
    await settingsPage.open(SETTINGS_ROUTE);

    const modalControls = authenticatedPage.getByTestId(
      'settings-modal-controls',
    );
    await modalControls.getByTestId('organization-switcher-trigger').click();
    await authenticatedPage
      .getByRole('option', { name: 'All organizations' })
      .click();

    // Both organizations are read independently via the existing single-org settings route.
    await expect
      .poll(() => [...new Set(readOrgIds)].sort())
      .toEqual([FIRST_ORG.id, SECOND_ORG.id].sort());

    // Differing defaultLocale renders the Mixed badge.
    await expect(
      authenticatedPage.getByTestId('mixed-badge-default-locale'),
    ).toHaveText('Mixed');

    // Selecting a new language opens the confirmation listing both organizations.
    await authenticatedPage.getByTestId('org-default-locale-trigger').click();
    await authenticatedPage.getByRole('option', { name: 'Deutsch' }).click();

    const confirmDialog = authenticatedPage.getByTestId(
      'multi-org-confirm-dialog',
    );
    await expect(confirmDialog).toBeVisible();
    await expect(confirmDialog).toContainText('Apply to 2 organizations');
    const confirmList = confirmDialog.getByTestId('multi-org-confirm-list');
    await expect(confirmList).toContainText('Test Organization');
    await expect(confirmList).toContainText('Second Studio');

    // Cancelling fires zero writes.
    await confirmDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirmDialog).toHaveCount(0);
    expect(patchedOrgIds).toEqual([]);

    // Confirming fans out one PATCH per organization and reports the 403 for Second Studio.
    await authenticatedPage.getByTestId('org-default-locale-trigger').click();
    await authenticatedPage.getByRole('option', { name: 'Deutsch' }).click();
    await authenticatedPage.getByTestId('multi-org-confirm-apply').click();

    await expect
      .poll(() => [...patchedOrgIds].sort())
      .toEqual([FIRST_ORG.id, SECOND_ORG.id].sort());

    const failureReport = authenticatedPage.getByTestId(
      'multi-org-failure-report',
    );
    await expect(failureReport).toBeVisible();
    await expect(failureReport).toContainText('Second Studio');
    await expect(failureReport).toContainText(
      'Required roles: owner, admin. Your role: user',
    );
    await expect(failureReport).not.toContainText('Test Organization');
  });

  test('Connectors modal: shows Mixed provider status and bulk-edits webhooks across organizations', async ({
    authenticatedPage,
  }) => {
    await mockMultiOrgMembership(authenticatedPage);

    const byokByOrg: Record<string, IByokProviderStatus[]> = {
      [FIRST_ORG.id]: [
        {
          description: 'Open models',
          docsUrl: 'https://replicate.com/account/api-tokens',
          hasKey: true,
          isEnabled: true,
          label: 'Replicate',
          maskedKey: 'r8_****1234',
          provider: 'replicate',
          requiresSecret: false,
        },
      ],
      [SECOND_ORG.id]: [
        {
          description: 'Open models',
          docsUrl: 'https://replicate.com/account/api-tokens',
          hasKey: false,
          isEnabled: false,
          label: 'Replicate',
          maskedKey: null,
          provider: 'replicate',
          requiresSecret: false,
        },
      ],
    };

    const webhookSettingsByOrg: Record<string, Record<string, unknown>> = {
      [FIRST_ORG.id]: {
        ...generateMockOrganizationSettings(),
        id: 'settings-first',
        isWebhookEnabled: true,
        organizationId: FIRST_ORG.id,
        webhookEndpoint: 'https://hooks.first.example/genfeed',
        webhookEventTypes: ['release.published'],
      },
      [SECOND_ORG.id]: {
        ...generateMockOrganizationSettings(),
        id: 'settings-second',
        isWebhookEnabled: false,
        organizationId: SECOND_ORG.id,
        webhookEndpoint: 'https://hooks.second.example/genfeed',
        webhookEventTypes: ['target.failed'],
      },
    };
    const webhookPatchedOrgIds: string[] = [];

    await authenticatedPage.route(
      /\/organizations\/([^/]+)\/settings\/byok\/?(?:\?|$)/,
      async (route: Route) => {
        const match = route
          .request()
          .url()
          .match(/\/organizations\/([^/]+)\/settings\/byok/);
        const orgId = match?.[1] ?? '';
        if (route.request().method() === 'GET' && byokByOrg[orgId]) {
          await route.fulfill({
            body: JSON.stringify(byokByOrg[orgId]),
            contentType: 'application/json',
            status: 200,
          });
          return;
        }
        await route.fallback();
      },
    );

    await authenticatedPage.route(
      /\/organizations\/([^/]+)\/settings(?:\?|$)/,
      async (route: Route) => {
        const match = route
          .request()
          .url()
          .match(/\/organizations\/([^/]+)\/settings/);
        const orgId = match?.[1] ?? '';
        if (route.request().method() === 'GET' && webhookSettingsByOrg[orgId]) {
          await route.fulfill({
            body: JSON.stringify(
              wrapOrganizationSettings(
                webhookSettingsByOrg[orgId],
                String(webhookSettingsByOrg[orgId].id),
              ),
            ),
            contentType: 'application/json',
            status: 200,
          });
          return;
        }
        if (
          route.request().method() === 'PATCH' &&
          webhookSettingsByOrg[orgId]
        ) {
          webhookPatchedOrgIds.push(orgId);
          webhookSettingsByOrg[orgId] = {
            ...webhookSettingsByOrg[orgId],
            isWebhookEnabled: true,
            webhookEndpoint: 'https://hooks.shared.example/genfeed',
          };
          await route.fulfill({
            body: JSON.stringify(
              wrapOrganizationSettings(
                webhookSettingsByOrg[orgId],
                String(webhookSettingsByOrg[orgId].id),
              ),
            ),
            contentType: 'application/json',
            status: 200,
          });
          return;
        }
        await route.fallback();
      },
    );

    const settingsPage = new SettingsPage(authenticatedPage);
    await settingsPage.open(PROVIDERS_ROUTE);

    const modalControls = authenticatedPage.getByTestId(
      'connectors-modal-controls',
    );
    await modalControls.getByTestId('organization-switcher-trigger').click();
    await authenticatedPage
      .getByRole('option', { name: 'All organizations' })
      .click();

    await expect(
      authenticatedPage.getByTestId('mixed-badge-provider-replicate'),
    ).toHaveText('Mixed');

    // Switch to Webhooks inside the Connectors modal while staying in All organizations scope.
    await authenticatedPage
      .getByTestId('connectors-modal-menu')
      .getByRole('button', { name: 'Webhooks' })
      .click();

    const table = settingsPage.connectorsPage.getByRole('table', {
      name: 'Endpoints',
    });
    await expect(table).toContainText('Test Organization');
    await expect(table).toContainText('Second Studio');

    await authenticatedPage.getByTestId('webhooks-edit-all').click();
    await expect(
      authenticatedPage.getByTestId('mixed-badge-webhook-endpoint'),
    ).toHaveText('Mixed');

    await authenticatedPage
      .locator('#webhook-endpoint')
      .fill('https://hooks.shared.example/genfeed');
    await authenticatedPage
      .getByTestId('webhook-edit-page')
      .getByRole('button', { name: 'Save' })
      .click();

    const confirmDialog = authenticatedPage.getByTestId(
      'multi-org-confirm-dialog',
    );
    await expect(confirmDialog).toContainText('Apply to 2 organizations');
    await confirmDialog.getByTestId('multi-org-confirm-apply').click();

    await expect
      .poll(() => [...webhookPatchedOrgIds].sort())
      .toEqual([FIRST_ORG.id, SECOND_ORG.id].sort());
  });
});
