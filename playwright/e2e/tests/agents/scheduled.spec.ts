import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  mockActiveSubscription,
  mockAutomationData,
  mockScheduledWorkflows,
  type ScheduledWorkflowMock,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { brandPath } from '../../utils/app-chrome';
import {
  isPlaywrightAuthBypassed,
  PLAYWRIGHT_AUTH_BYPASS_SKIP,
} from '../../utils/playwright-auth-bypass';

const HOUR_MS = 3_600_000;

function scheduledWorkflows(): ScheduledWorkflowMock[] {
  return [
    {
      id: 'workflow-reel',
      isScheduleEnabled: true,
      label: 'Clip to Reel',
      lastExecutedAt: new Date(Date.now() - 2 * HOUR_MS).toISOString(),
      nextRunAt: new Date(Date.now() + 22 * HOUR_MS).toISOString(),
      schedule: '0 12 * * *',
      timezone: 'UTC',
    },
    {
      id: 'workflow-newsletter',
      isScheduleEnabled: false,
      label: 'Newsletter draft',
      nextRunAt: null,
      schedule: '0 9 * * 1',
      timezone: 'UTC',
    },
  ];
}

test.describe('Scheduled', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockAutomationData(authenticatedPage);
    await mockScheduledWorkflows(authenticatedPage, scheduledWorkflows());
  });

  test('lists scheduled workflows and agents with their cadence and status', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(brandPath(APP_ROUTES.AUTOMATION.SCHEDULED));

    await expect(authenticatedPage).toHaveURL(/automation\/scheduled/);
    const table = authenticatedPage.getByRole('table', {
      exact: true,
      name: 'Scheduled',
    });

    const reel = table.getByRole('row').filter({ hasText: 'Clip to Reel' });
    await expect(reel).toContainText('Every day at noon');
    await expect(reel).toContainText('Active');

    const newsletter = table
      .getByRole('row')
      .filter({ hasText: 'Newsletter draft' });
    await expect(newsletter).toContainText('Mondays at 9:00 AM');
    await expect(newsletter).toContainText('Paused');

    // The agent from the shared automation mock runs daily.
    const agent = table
      .getByRole('row')
      .filter({ hasText: 'Growth Autopilot' });
    await expect(agent).toContainText('Every day');
  });

  test('opens a schedule in the side panel with a link to the workflow', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(brandPath(APP_ROUTES.AUTOMATION.SCHEDULED));

    const row = authenticatedPage
      .getByRole('row')
      .filter({ hasText: 'Clip to Reel' });
    await row.getByRole('cell').first().click();

    const sidebar = authenticatedPage.getByRole('complementary', {
      name: 'Side panel',
    });
    await expect(
      sidebar.getByRole('link', { exact: true, name: 'Open workflow' }),
    ).toHaveAttribute(
      'href',
      brandPath(`${APP_ROUTES.AUTOMATION.WORKFLOWS}/workflow-reel`),
    );
  });

  test('pauses a workflow schedule without losing its cadence', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(brandPath(APP_ROUTES.AUTOMATION.SCHEDULED));

    const row = authenticatedPage
      .getByRole('row')
      .filter({ hasText: 'Clip to Reel' });
    await row.hover();
    await row.getByRole('button', { name: 'More actions' }).click();

    const patch = authenticatedPage.waitForRequest(
      (request) =>
        request.method() === 'PATCH' &&
        request.url().includes('/workflows/workflow-reel'),
    );
    await authenticatedPage.getByRole('menuitem', { name: 'Pause' }).click();

    expect((await patch).postDataJSON()).toMatchObject({
      isScheduleEnabled: false,
      schedule: '0 12 * * *',
    });
    await expect(row).toContainText('Paused');
  });

  test('narrows the list with the Filters menu', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(
      brandPath(`${APP_ROUTES.AUTOMATION.SCHEDULED}?status=paused`),
    );

    await expect(authenticatedPage.getByText('Newsletter draft')).toBeVisible();
    await expect(authenticatedPage.getByText('Clip to Reel')).toBeHidden();
  });

  test('is a row in the Automation sidebar', async ({ authenticatedPage }) => {
    await authenticatedPage.goto(brandPath(APP_ROUTES.AUTOMATION.SCHEDULED));

    await expect(
      authenticatedPage.getByRole('link', { exact: true, name: 'Scheduled' }),
    ).toHaveAttribute('aria-current', 'page');
  });
});

// Outside the authenticated describe so its beforeEach does not share the page
// with `unauthenticatedPage` (same reason as the runs spec).
test.describe('Scheduled (unauthenticated)', () => {
  test.skip(isPlaywrightAuthBypassed(), PLAYWRIGHT_AUTH_BYPASS_SKIP);

  test('redirects unauthenticated users from the scheduled page', async ({
    unauthenticatedPage,
  }) => {
    await unauthenticatedPage.goto(APP_ROUTES.AUTOMATION.SCHEDULED);

    await unauthenticatedPage.waitForURL(/\/login/, { timeout: 15000 });
    expect(unauthenticatedPage.url()).toMatch(/\/login/);
  });
});
