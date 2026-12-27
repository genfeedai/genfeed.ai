import type { ICostReportWorkflowRun } from '@genfeedai/contracts/interfaces/billing';
import type { Page } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';

const USAGE_ROUTES = [
  '/test-org/~/agent?settings=organization%2Fusage',
  '/test-org/brand-1/agent?settings=brand%2Fusage',
];

test.describe('Usage with the default API fixtures', () => {
  for (const path of USAGE_ROUTES) {
    test(`renders an empty cost summary at ${path}`, async ({
      authenticatedPage,
    }) => {
      const summaryResponse = authenticatedPage.waitForResponse((response) => {
        const url = new URL(response.url());
        return (
          url.pathname === '/v1/costs/summary' &&
          response.request().method() === 'GET'
        );
      });

      await authenticatedPage.goto(path, { waitUntil: 'domcontentloaded' });
      expect((await summaryResponse).ok()).toBe(true);

      await expect(
        authenticatedPage.getByTestId('settings-modal-title'),
      ).toHaveText('Usage');
      // Usage is a share of the period, never a credit total.
      await expect(authenticatedPage.getByText(/\bGEN\b/)).toHaveCount(0);
      await expect(
        authenticatedPage.getByRole('heading', {
          name: 'Daily usage (% of this period)',
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        authenticatedPage.getByRole('heading', {
          name: 'Daily generations',
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        authenticatedPage
          .getByText('No usage in this period', { exact: true })
          .first(),
      ).toBeVisible();
    });
  }
});

const RUN_TOTAL = 60;

/** Serves 60 runs, newest first, a page at a time like the API does. */
async function mockWorkflowRuns(page: Page): Promise<void> {
  const samples: Partial<ICostReportWorkflowRun>[] = [
    { workflowLabel: 'Weekly Reel from top post' },
    {
      credits: 24,
      startedBy: 'member',
      startedByName: 'Ada Lovelace',
      workflowLabel: 'Carousel from blog post',
    },
    {
      creditState: 'partial',
      credits: 89,
      startedBy: 'agent',
      status: 'FAILED' as ICostReportWorkflowRun['status'],
      workflowLabel: 'Product video, 3 versions',
    },
    { credits: 0, workflowLabel: 'Daily news scan' },
    {
      brandId: null,
      brandLabel: null,
      creditState: 'pending',
      credits: null,
      startedBy: 'member',
      startedByName: 'Ada Lovelace',
      status: 'RUNNING' as ICostReportWorkflowRun['status'],
      workflowLabel: 'Caption rewrite',
    },
  ];
  await page.route(/\/v1\/costs\/workflows\?/, async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const limit = Number(params.get('limit'));
    const skip = Number(params.get('skip'));
    const data = Array.from(
      { length: Math.min(limit, RUN_TOTAL - skip) },
      (_, offset) => {
        const index = skip + offset;
        const attributes: Omit<ICostReportWorkflowRun, 'id'> = {
          brandId: 'brand-1',
          brandLabel: 'Test Brand',
          canOpen: true,
          createdAt: new Date(
            Date.UTC(2026, 11, 27, 13, 2) - index * 5_400_000,
          ).toISOString(),
          creditState: 'final',
          credits: 296,
          isAwaitingApproval: false,
          startedBy: 'schedule',
          startedByName: null,
          status: 'COMPLETED' as ICostReportWorkflowRun['status'],
          workflowLabel: null,
          ...samples[index % samples.length],
        };
        return {
          attributes,
          id: `run-${index}`,
          type: 'cost-report-workflow-run',
        };
      },
    );
    await route.fulfill({
      contentType: 'application/json',
      json: {
        data,
        links: {
          pagination: {
            limit,
            page: skip / limit + 1,
            pages: Math.ceil(RUN_TOTAL / limit),
            total: RUN_TOTAL,
          },
        },
      },
    });
  });
}

test('pages workflow runs and opens the one that is clicked', async ({
  authenticatedPage,
}) => {
  await mockWorkflowRuns(authenticatedPage);
  await authenticatedPage.goto(USAGE_ROUTES[0], {
    waitUntil: 'domcontentloaded',
  });
  await authenticatedPage.getByRole('radio', { name: 'Workflows' }).click();

  const table = authenticatedPage.getByRole('table', { name: 'Workflow runs' });
  await expect(table.getByRole('row')).toHaveCount(26);
  await expect(authenticatedPage.getByText('60 runs')).toBeVisible();
  await expect(table.getByText('Completed').first()).toBeVisible();
  await expect(
    table.getByText('89 GEN so far').filter({ visible: true }).first(),
  ).toBeVisible();
  // Credits are what the page is for, so they never need sideways scrolling.
  await expect(
    table.getByRole('columnheader', { name: 'Credits' }),
  ).toBeInViewport({ ratio: 1 });
  await expect(
    table.getByText('Not final yet').filter({ visible: true }).first(),
  ).toBeVisible();

  await authenticatedPage.getByRole('link', { name: /next page/i }).click();
  await authenticatedPage.getByRole('link', { name: /next page/i }).click();
  await expect(table.getByRole('row')).toHaveCount(11);

  await table
    .getByRole('link', { name: 'Weekly Reel from top post' })
    .first()
    .click();
  await expect(authenticatedPage).toHaveURL(
    /\/test-org\/brand-1\/automation\/runs\/run-50$/,
  );
});

test('shows what a workflow run cost without scrolling sideways on a phone, and opens it', async ({
  authenticatedPage,
}) => {
  await authenticatedPage.setViewportSize({ height: 844, width: 390 });
  await mockWorkflowRuns(authenticatedPage);
  await authenticatedPage.goto(USAGE_ROUTES[0], {
    waitUntil: 'domcontentloaded',
  });
  await authenticatedPage.getByRole('radio', { name: 'Workflows' }).click();

  const amount = authenticatedPage
    .getByRole('table', { name: 'Workflow runs' })
    .getByText('296 GEN')
    .filter({ visible: true })
    .first();
  const box = await amount.boundingBox();
  expect(box).not.toBeNull();
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(374);

  await authenticatedPage
    .getByRole('table', { name: 'Workflow runs' })
    .getByRole('link')
    .first()
    .click();
  await expect(authenticatedPage).toHaveURL(
    /\/test-org\/brand-1\/automation\/runs\/run-0$/,
  );
});
