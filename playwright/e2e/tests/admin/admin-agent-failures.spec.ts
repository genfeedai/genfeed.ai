import { AgentFailureReason } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import { buildExecutionJsonApiResource } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';

test.describe('Admin agent failures', () => {
  test.setTimeout(90_000);

  test('keeps the error readable on a phone', async ({ adminPage: page }) => {
    const failedAt = new Date().toISOString();
    await page.route(
      createPlaywrightMockApiRoutePattern(
        'workflow-executions/admin/failures(?:\\?.*)?$',
      ),
      async (route) => {
        await route.fulfill({
          json: {
            data: [
              buildExecutionJsonApiResource('run-failed', {
                completedAt: failedAt,
                createdAt: failedAt,
                error: 'Provider timed out',
                failureReason: AgentFailureReason.TIMEOUT,
                organization: { id: 'org-1', label: 'Test Organization' },
                organizationId: 'org-1',
                status: 'FAILED',
                workflow: { id: 'workflow-1', label: 'Podcast clips' },
                workflowId: 'workflow-1',
              }),
            ],
          },
        });
      },
    );

    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto(APP_ROUTES.ADMIN.AUTOMATION.AGENT_FAILURES, {
      waitUntil: 'domcontentloaded',
    });

    const error = page
      .getByRole('table')
      .getByText('Provider timed out', { exact: true });
    await expect(error).toBeVisible({ timeout: 60_000 });
    const isCutOff = await error.evaluate(
      (element) => element.scrollWidth > element.clientWidth,
    );
    expect(isCutOff).toBe(false);
  });
});
