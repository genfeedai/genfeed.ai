import {
  APP_ROUTES,
  getSettingsLandingPath,
} from '@genfeedai/contracts/constants';
import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { orgPath, orgSettingsRoute } from '../utils/app-chrome';
import {
  assertRouteRenders,
  expectNoErrorOverlay,
} from '../utils/route-assertions';

/**
 * Page Object Model for the Settings surfaces.
 *
 * Settings is a window over the page on screen (`?settings=<scope>/<page>`)
 * with its own menu (settings-menu-items.config.ts). Every navigation helper here asserts the destination
 * rendered without an HTTP error, framework overlay or ErrorBoundary fallback.
 *
 * @module settings.page
 */
export class SettingsPage {
  readonly page: Page;
  readonly url = APP_ROUTES.SETTINGS.PERSONAL;

  // The window: its page area, the open page's name and the menu. It is a
  // dialog portal outside the workspace canvas region.
  readonly modalPage: Locator;
  readonly title: Locator;
  readonly menu: Locator;

  // Personal settings (settings-profile-page.tsx)
  readonly profileSection: Locator;
  readonly localeTrigger: Locator;
  readonly appearanceTrigger: Locator;
  readonly agentModeTrigger: Locator;
  readonly accountMenuAvatar: Locator;

  // API keys (connectors/api-keys/content.tsx)
  readonly generateApiKeyButton: Locator;

  // Organization identity defaults
  readonly orgIdentityCard: Locator;
  readonly orgDefaultAvatarTrigger: Locator;
  readonly saveOrgIdentityButton: Locator;
  readonly browseAvatarLibraryButton: Locator;

  constructor(page: Page) {
    this.page = page;

    this.modalPage = page.getByTestId('settings-modal-page');
    this.title = page.getByTestId('settings-modal-title');
    this.menu = page.getByTestId('settings-modal-menu');

    this.profileSection = this.modalPage.getByRole('heading', {
      exact: true,
      name: 'Profile',
    });
    this.localeTrigger = page.getByTestId('personal-locale-trigger');
    this.appearanceTrigger = page.getByTestId('personal-appearance-trigger');
    this.agentModeTrigger = page.getByTestId('personal-agent-mode-trigger');
    // The user's account menu lives in the app rail, outside the settings
    // navigation sidebar. Scope to its owner to avoid the mobile drawer copy.
    this.accountMenuAvatar = page
      .getByTestId('app-rail-account')
      .getByRole('button', { name: 'Open account menu' })
      .locator('img');

    // The empty list repeats the action, so take the first.
    this.generateApiKeyButton = this.modalPage
      .getByRole('button', { exact: true, name: 'Create key' })
      .first();

    this.orgIdentityCard = page.getByTestId('org-identity-defaults-card');
    this.orgDefaultAvatarTrigger = page.getByTestId(
      'org-default-avatar-trigger',
    );
    this.saveOrgIdentityButton = page.getByTestId('save-org-identity');
    this.browseAvatarLibraryButton = page.getByTestId('browse-avatar-library');
  }

  /**
   * Navigate to a settings route and assert it rendered cleanly.
   */
  async open(route: string): Promise<void> {
    await assertRouteRenders(this.page, route, { timeout: 60000 });
  }

  /** The signed-in person's own settings. */
  async goto(): Promise<void> {
    await this.open(this.url);
    await expect(this.title).toHaveText('Personal');
  }

  // Organization-scoped routes use the explicit E2E org slug
  // (orgSettingsRoute), not the bare path: the proxy's active-workspace
  // resolution for a path without a workspace is cached server-side per
  // session and is not deterministic across parallel workers sharing one dev
  // server.
  async goToBilling(): Promise<void> {
    await this.open(orgSettingsRoute(APP_ROUTES.SETTINGS.CREDITS));
  }

  async goToOrganization(): Promise<void> {
    await this.open(orgSettingsRoute(APP_ROUTES.SETTINGS.GENERAL));
  }

  async goToApiKeys(): Promise<void> {
    await this.open(orgPath(getSettingsLandingPath('organization/api-keys')));
  }

  /** Pick a page from the window's menu. */
  async navigateFromMenu(name: string): Promise<void> {
    await this.menu.getByRole('button', { exact: true, name }).click();
    await expect(this.title).toHaveText(name);
    await expectNoErrorOverlay(this.page);
  }
}
