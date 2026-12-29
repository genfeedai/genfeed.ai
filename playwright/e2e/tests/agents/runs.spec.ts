import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  mockActiveSubscription,
  mockAutomationData,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { brandPath } from '../../utils/app-chrome';
import {
  isPlaywrightAuthBypassed,
  PLAYWRIGHT_AUTH_BYPASS_SKIP,
} from '../../utils/playwright-auth-bypass';

test.describe('Workflow Execution Runs', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockAutomationData(authenticatedPage);
  });

  test('loads the runs page with execution stats and history', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(
      brandPath(`${APP_ROUTES.AUTOMATION.RUNS}?view=runs`),
    );

    await expect(authenticatedPage).toHaveURL(/automation\/runs/);
    await expect(
      authenticatedPage.getByRole('heading', {
        exact: true,
        level: 1,
        name: 'Runs',
      }),
    ).toBeAttached();
    // The run history sits in its own section, below what is planned.
    await expect(
      authenticatedPage.getByRole('heading', {
        exact: true,
        level: 2,
        name: 'Runs',
      }),
    ).toBeVisible();
    const history = authenticatedPage.getByRole('table', {
      exact: true,
      name: 'Recent runs',
    });
    await expect(history.getByRole('row')).toHaveCount(3);
    await expect(
      history.getByRole('columnheader', { name: /credit/i }),
    ).toHaveCount(0);

    for (const execution of [
      { duration: '18s', id: 'execution-1', label: 'Trend scan' },
      {
        duration: '9s',
        id: 'execution-2',
        label: 'Caption draft',
      },
    ]) {
      const row = history.getByRole('row').filter({ hasText: execution.label });
      await expect(row).toBeVisible();
      await expect(
        row.getByRole('cell', { exact: true, name: 'Completed' }),
      ).toBeVisible();
      await expect(
        row.getByRole('cell', { exact: true, name: execution.duration }),
      ).toBeVisible();
      const detailsHref = brandPath(
        `${APP_ROUTES.AUTOMATION.RUNS}/${execution.id}`,
      );
      // The run name links to the detail page...
      await expect(
        row.getByRole('link', { exact: true, name: execution.label }),
      ).toHaveAttribute('href', detailsHref);
      // ...and clicking the rest of the row opens the right sidebar, which
      // carries the link to the full page. Click the first cell's padding so the
      // click lands on the row, not on the name link.
      await row
        .getByRole('cell')
        .first()
        .click({ position: { x: 4, y: 4 } });
      const sidebar = authenticatedPage.getByRole('complementary', {
        name: 'Side Panel',
      });
      await expect(
        sidebar.getByRole('heading', { name: execution.label }),
      ).toBeVisible();
      await expect(
        sidebar.getByRole('button', { name: 'Run again' }),
      ).toBeVisible();
      await sidebar.getByRole('button', { name: 'More actions' }).click();
      await expect(
        authenticatedPage.getByRole('menuitem', { name: 'Open full page' }),
      ).toHaveAttribute('href', detailsHref);
      await authenticatedPage.keyboard.press('Escape');
    }
  });

  test('filters run history from the search box', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(
      brandPath(`${APP_ROUTES.AUTOMATION.RUNS}?view=runs`),
    );

    await expect(authenticatedPage.getByText('Caption draft')).toBeVisible();

    await authenticatedPage.getByPlaceholder('Search runs').fill('trend');

    await expect(authenticatedPage.getByText('Trend scan')).toBeVisible();
    await expect(authenticatedPage.getByText('Caption draft')).toBeHidden();
  });
});

// Outside the authenticated describe: its beforeEach shares the page with
// `unauthenticatedPage`, so the authenticated shell's late requests tripped the
// network guard (nightly shard 8). The skip must run before any fixture sets up.
test.describe('Workflow Execution Runs (unauthenticated)', () => {
  test.skip(isPlaywrightAuthBypassed(), PLAYWRIGHT_AUTH_BYPASS_SKIP);

  test('redirects unauthenticated users from the runs page', async ({
    unauthenticatedPage,
  }) => {
    await unauthenticatedPage.goto(APP_ROUTES.AUTOMATION.RUNS);

    await unauthenticatedPage.waitForURL(/\/login/, { timeout: 15000 });
    expect(unauthenticatedPage.url()).toMatch(/\/login/);
  });
});
