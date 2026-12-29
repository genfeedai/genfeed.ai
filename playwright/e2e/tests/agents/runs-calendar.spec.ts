import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Route } from '@playwright/test';
import {
  buildExecutionJsonApiResource,
  mockActiveSubscription,
  mockAutomationData,
  mockScheduledConversations,
  mockScheduledWorkflows,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { brandPath } from '../../utils/app-chrome';

const runsPath = brandPath(APP_ROUTES.AUTOMATION.RUNS);

const calendarRuns = [
  { id: 'run-failed', label: 'Podcast clips', status: 'FAILED' },
  { id: 'run-done', label: 'Trend scan', status: 'COMPLETED' },
];

function buildRun({ id, label, status }: (typeof calendarRuns)[number]) {
  const createdAt = new Date().toISOString();
  return buildExecutionJsonApiResource(id, {
    createdAt,
    metadata: { label },
    nodeResults: [],
    startedAt: createdAt,
    status,
    trigger: 'SCHEDULED',
    workflow: { id: `workflow-${id}`, label },
  });
}

/** Answers the calendar's date window the way the API does. */
async function fulfillRunsInWindow(route: Route): Promise<void> {
  const { searchParams } = new URL(route.request().url());
  const from = searchParams.get('createdFrom');
  const to = searchParams.get('createdTo');
  if (route.request().method() !== 'GET' || !from || !to) {
    await route.fallback();
    return;
  }
  const createdAt = new Date().toISOString();
  const isInWindow = createdAt >= from && createdAt < to;

  await route.fulfill({
    json: { data: isInWindow ? calendarRuns.map(buildRun) : [] },
  });
}

test.describe('Runs calendar', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockAutomationData(authenticatedPage);
    await mockScheduledConversations(authenticatedPage, []);
    await mockScheduledWorkflows(authenticatedPage, [
      {
        id: 'workflow-reel',
        isScheduleEnabled: true,
        label: 'Clip to Reel',
        nextRunAt: new Date(Date.now() + 3_600_000).toISOString(),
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
    ]);
    await authenticatedPage.route(
      (url) => url.pathname.endsWith('/workflow-executions'),
      fulfillRunsInWindow,
    );
    for (const run of calendarRuns) {
      await authenticatedPage.route(
        (url) => url.pathname.endsWith(`/workflow-executions/${run.id}`),
        (route) => route.fulfill({ json: { data: buildRun(run) } }),
      );
    }
  });

  test('shows past runs, then every upcoming one, and opens each', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(`${runsPath}?view=week`);

    const failed = authenticatedPage
      .locator('.gen-calendar-event')
      .filter({ hasText: 'Podcast clips' });
    await expect(failed).toContainText('Failed');
    await expect(
      authenticatedPage.getByRole('button', { exact: true, name: 'Today' }),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('1 paused schedule is not on the calendar.'),
    ).toBeVisible();

    await authenticatedPage
      .getByRole('button', { name: 'Next period' })
      .click();
    const upcoming = authenticatedPage
      .locator('.gen-calendar-event')
      .filter({ hasText: 'Clip to Reel' });
    await expect(upcoming).toHaveCount(7);
    await expect(failed).toBeHidden();
    await upcoming.first().click();
    await expect(authenticatedPage.getByRole('dialog')).toBeVisible();
    await authenticatedPage.keyboard.press('Escape');

    await authenticatedPage
      .getByRole('button', { name: 'Previous period' })
      .click();
    await failed.click();
    await expect(authenticatedPage).toHaveURL(/\/automation\/runs\/run-failed/);
    await expect(
      authenticatedPage.getByRole('heading', { name: 'Podcast clips' }),
    ).toBeVisible();
  });

  test('opens on the list and switches to the calendar and back', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(runsPath);
    await expect(
      authenticatedPage
        .getByRole('table', { exact: true, name: 'Planned' })
        .getByText('Clip to Reel'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('table', {
        exact: true,
        name: 'Recent runs',
      }),
    ).toBeVisible();

    for (const [name, view, current] of [
      ['Calendar', 'week', 'List'],
      ['Month', 'month', 'Week'],
      ['Day', 'day', 'Month'],
    ]) {
      await authenticatedPage
        .getByRole('button', { exact: true, name: `View: ${current}` })
        .click();
      await authenticatedPage
        .getByRole('menuitemradio', { exact: true, name })
        .click();
      await expect(authenticatedPage).toHaveURL(new RegExp(`view=${view}$`));
      await expect(
        authenticatedPage.getByText('Podcast clips').first(),
      ).toBeVisible();
    }

    await authenticatedPage
      .getByRole('button', { exact: true, name: 'View: Calendar' })
      .click();
    await authenticatedPage
      .getByRole('menuitemradio', { exact: true, name: 'List' })
      .click();
    await expect(
      authenticatedPage.getByRole('table', {
        exact: true,
        name: 'Recent runs',
      }),
    ).toBeVisible();
  });

  test('keeps names readable in both lists on a phone', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 844, width: 390 });

    for (const [view, name] of [
      ['schedules', 'Clip to Reel'],
      ['runs', 'Trend scan'],
    ]) {
      await authenticatedPage.goto(`${runsPath}?view=${view}`);
      const label = authenticatedPage
        .getByRole('table')
        .getByText(name, { exact: true })
        .first();
      await expect(label).toBeVisible();
      const isCutOff = await label.evaluate(
        (element) => element.scrollWidth > element.clientWidth,
      );
      expect(isCutOff).toBe(false);
    }
  });
});
