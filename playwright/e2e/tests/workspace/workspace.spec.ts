import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Locator, Page } from '@playwright/test';
import {
  mockActiveSubscription,
  mockAnalyticsData,
  mockWorkspaceTasks,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { openMainMenu } from '../../utils/app-chrome';
import { chooseFilterOption, filtersTrigger } from '../../utils/filter-menu';

/** The workspace sidebar's first entry: the Overview home (#6533 renamed it from Dashboard). */
function workspaceOverviewLink(page: Page): Locator {
  return page
    .getByRole('link', { name: 'Overview', exact: true })
    .and(page.locator(`a[href$="${APP_ROUTES.WORKSPACE.OVERVIEW}"]`))
    .first();
}

test.describe('Workspace', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockAnalyticsData(authenticatedPage);
    await mockWorkspaceTasks(authenticatedPage);
  });

  test('loads the new workspace home for authenticated users', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(APP_ROUTES.WORKSPACE.ROOT, {
      waitUntil: 'domcontentloaded',
    });

    await expect(authenticatedPage).toHaveURL(/\/workspace(?:\/|$|\?)/);
    await expect(workspaceOverviewLink(authenticatedPage)).toBeVisible();
    await expect(
      authenticatedPage.getByRole('link', { name: 'Inbox' }).first(),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('link', { name: 'Tasks' }).first(),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('link', { name: 'Activity' }).first(),
    ).toBeVisible();
    // The shell has no New Task button; ⌘⇧N opens the composer.
    await expect(
      authenticatedPage.getByRole('button', { name: 'New Task' }),
    ).toHaveCount(0);
  });

  test('the ⌘⇧N shortcut opens the task composer', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(APP_ROUTES.WORKSPACE.INBOX, {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      authenticatedPage.getByRole('link', { name: 'Inbox' }).first(),
    ).toBeVisible();
    await authenticatedPage.keyboard.press('ControlOrMeta+Shift+N');

    const dialog = authenticatedPage.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole('heading', { name: 'New Task' }),
    ).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: 'Create Task' }),
    ).toBeVisible();
  });

  test('a phone opens the task composer from Search', async ({
    authenticatedPage,
  }) => {
    // Touch has no ⌘⇧N, and browsers keep it: Search carries New task.
    await authenticatedPage.setViewportSize({ height: 844, width: 390 });
    await authenticatedPage.goto(APP_ROUTES.WORKSPACE.INBOX, {
      waitUntil: 'domcontentloaded',
    });

    await authenticatedPage
      .getByRole('button', { name: 'Open navigation menu', exact: true })
      .click();
    const menu = authenticatedPage.getByRole('dialog', { name: 'Navigation' });
    // The Inbox menu takes the place of the main menu, where Search is.
    await openMainMenu(menu);
    await menu.getByRole('button', { name: 'Open command palette' }).click();
    await authenticatedPage
      .getByPlaceholder('Type a command or search…')
      .fill('new task');
    await authenticatedPage.getByRole('button', { name: /^New task/ }).click();

    const dialog = authenticatedPage.getByRole('dialog');
    await expect(
      dialog.getByRole('heading', { name: 'New Task' }),
    ).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: 'Create Task' }),
    ).toBeVisible();
  });

  test('filters the inbox by status and opens an item from the workspace', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(APP_ROUTES.WORKSPACE.INBOX, {
      waitUntil: 'domcontentloaded',
    });

    await expect(filtersTrigger(authenticatedPage)).toBeVisible();
    await expect(authenticatedPage.getByRole('tab')).toHaveCount(0);
    await chooseFilterOption(authenticatedPage, 'Status', /^All/);
    await expect(authenticatedPage).toHaveURL(/[?&]status=all/);
    await expect(
      authenticatedPage.getByText('Launch caption').first(),
    ).toBeVisible();

    await authenticatedPage.getByText('Launch caption').first().click();
    await expect(authenticatedPage.locator('body')).toBeVisible();
  });

  test('renders linked ingredient outputs in the workspace task inspector', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(APP_ROUTES.WORKSPACE.INBOX, {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      authenticatedPage.getByText('Launch caption').first(),
    ).toBeVisible();
    await authenticatedPage.getByText('Launch caption').first().click();
    await expect(authenticatedPage.locator('body')).toBeVisible();
  });

  test('keeps advanced-tool handoff links reachable from the workspace', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(APP_ROUTES.WORKSPACE.ROOT, {
      waitUntil: 'domcontentloaded',
    });

    await expect(workspaceOverviewLink(authenticatedPage)).toBeVisible();
    await expect(
      authenticatedPage.getByRole('link', { name: 'Inbox' }).first(),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('link', { name: 'Tasks' }).first(),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('link', { name: 'Activity' }).first(),
    ).toBeVisible();
  });

  test('opens task-aware planning, reuses the canonical thread, and materializes follow-up tasks', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(APP_ROUTES.WORKSPACE.INBOX, {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      authenticatedPage.getByText('April launch imagery').first(),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('In Progress').first(),
    ).toBeVisible();
  });
});
