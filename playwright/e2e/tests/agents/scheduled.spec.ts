import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  mockActiveSubscription,
  mockAutomationData,
  mockScheduledConversations,
  mockScheduledWorkflows,
  type ScheduledConversationMock,
  type ScheduledWorkflowMock,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { brandPath } from '../../utils/app-chrome';
import {
  isPlaywrightAuthBypassed,
  PLAYWRIGHT_AUTH_BYPASS_SKIP,
} from '../../utils/playwright-auth-bypass';

const HOUR_MS = 3_600_000;
const schedulesPath = brandPath(`${APP_ROUTES.AUTOMATION.RUNS}?view=schedules`);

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

function scheduledConversations(): ScheduledConversationMock[] {
  return [
    {
      agentType: 'general',
      id: 'conversation-plan',
      isEnabled: true,
      label: 'Weekly content plan',
      lastRunAt: new Date(Date.now() - 24 * HOUR_MS).toISOString(),
      lastStatus: 'completed',
      nextRunAt: new Date(Date.now() + 48 * HOUR_MS).toISOString(),
      prompt: "Plan this week's content",
      schedule: '0 18 * * 0',
      threadId: 'thread-plan',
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
    await mockScheduledConversations(
      authenticatedPage,
      scheduledConversations(),
    );
  });

  test('lists scheduled workflows and agents with their cadence and status', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(schedulesPath);

    await expect(authenticatedPage).toHaveURL(
      /automation\/runs\?view=schedules/,
    );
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

  test('lists a scheduled conversation and opens its thread from the side panel', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(schedulesPath);

    const row = authenticatedPage
      .getByRole('row')
      .filter({ hasText: 'Weekly content plan' });
    await expect(row).toContainText('Sundays at 6:00 PM');
    await expect(row).toContainText('Conversation');

    await row.getByRole('cell').first().click();
    const sidebar = authenticatedPage.getByRole('complementary', {
      name: 'Side panel',
    });
    await sidebar.getByRole('button', { name: 'More actions' }).click();
    await expect(
      authenticatedPage.getByRole('menuitem', { name: 'Open conversation' }),
    ).toHaveAttribute('href', brandPath('/agent/thread-plan'));
  });

  test('schedules a new conversation from the header', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(schedulesPath);

    await authenticatedPage
      .getByRole('button', { exact: true, name: 'New' })
      .click();
    await authenticatedPage
      .getByRole('menuitem', { name: 'Schedule a conversation' })
      .click();
    const dialog = authenticatedPage.getByRole('dialog');
    await dialog.getByLabel('Name').fill('Friday recap');
    await dialog.getByLabel('Message').fill('Recap the week for the brand');

    const create = authenticatedPage.waitForRequest(
      (request) =>
        request.method() === 'POST' &&
        request.url().includes('/scheduled-conversations'),
    );
    await dialog.getByRole('button', { name: 'Save' }).click();

    expect((await create).postDataJSON()).toMatchObject({
      label: 'Friday recap',
      prompt: 'Recap the week for the brand',
      schedule: '0 18 * * 0',
    });
    await expect(
      authenticatedPage.getByRole('row').filter({ hasText: 'Friday recap' }),
    ).toBeVisible();
  });

  test('opens a schedule in the side panel with a link to the workflow', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(schedulesPath);

    const row = authenticatedPage
      .getByRole('row')
      .filter({ hasText: 'Clip to Reel' });
    await row.getByRole('cell').first().click();

    const sidebar = authenticatedPage.getByRole('complementary', {
      name: 'Side panel',
    });
    await sidebar.getByRole('button', { name: 'More actions' }).click();
    await expect(
      authenticatedPage.getByRole('menuitem', { name: 'Open workflow' }),
    ).toHaveAttribute(
      'href',
      brandPath(`${APP_ROUTES.AUTOMATION.WORKFLOWS}/workflow-reel`),
    );
  });

  test('pauses a workflow schedule without losing its cadence', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(schedulesPath);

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
    await authenticatedPage.goto(`${schedulesPath}&status=paused`);

    await expect(authenticatedPage.getByText('Newsletter draft')).toBeVisible();
    await expect(authenticatedPage.getByText('Clip to Reel')).toBeHidden();
  });

  test('opens the schedules view of Runs from the old address', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(brandPath(APP_ROUTES.AUTOMATION.SCHEDULED));

    await expect(authenticatedPage).toHaveURL(
      /automation\/runs\?view=schedules$/,
    );
    await expect(
      authenticatedPage.getByRole('table', { exact: true, name: 'Scheduled' }),
    ).toBeVisible();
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
