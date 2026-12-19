import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  mockActiveSubscription,
  mockAutomationData,
  mockWorkflowCrud,
  mockWorkflowExecutions,
  mockWorkflowTemplates,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import {
  brandPath,
  pageIdentity,
  WORKFLOW_TEMPLATES_ROUTE,
} from '../../utils/app-chrome';
import { skipIfPlaywrightAuthBypassed } from '../../utils/playwright-auth-bypass';

/**
 * E2E Tests for Agents Sub-Routes
 *
 * Covers: /automation/campaigns (Programs), /automation/campaigns/new,
 *         /messages/outreach, /messages/outreach/new, /automation/runs,
 *         /automation/workflows, /automation/workflows/new, /automation/workflows/templates
 *
 * CRITICAL: All tests use mocked API responses.
 * No real backend calls occur.
 */
test.describe('Agents — Sub-Sections', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
  });

  test('programs page loads programs list', async ({ authenticatedPage }) => {
    await mockAutomationData(authenticatedPage);
    await authenticatedPage.goto(brandPath(APP_ROUTES.AUTOMATION.CAMPAIGNS), {
      waitUntil: 'domcontentloaded',
    });

    await expect(authenticatedPage).toHaveURL(/automation\/campaigns/);
    await expect(pageIdentity(authenticatedPage, 'Programs')).toBeVisible();
    await expect(
      authenticatedPage.getByRole('heading', { name: /^All programs/ }),
    ).toBeVisible();
  });

  test('campaigns/new shows program creation form', async ({
    authenticatedPage,
  }) => {
    await mockAutomationData(authenticatedPage);
    await authenticatedPage.goto(
      brandPath(APP_ROUTES.AUTOMATION.CAMPAIGNS_NEW),
      {
        waitUntil: 'domcontentloaded',
      },
    );

    await expect(authenticatedPage).toHaveURL(/automation\/campaigns\/new/);
    // Should show a creation form or wizard
    await expect(authenticatedPage.locator('form').first()).toBeVisible();
  });

  test('outreach sequences page loads under Messages', async ({
    authenticatedPage,
  }) => {
    await mockAutomationData(authenticatedPage);
    await authenticatedPage.goto(brandPath(APP_ROUTES.MESSAGES.OUTREACH));

    await expect(authenticatedPage).toHaveURL(/messages\/outreach/);
    await expect(
      pageIdentity(authenticatedPage, 'Outreach sequences'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('heading', {
        exact: true,
        name: 'Sequence statistics',
      }),
    ).toBeVisible();
  });

  test('outreach/new shows sequence creation form', async ({
    authenticatedPage,
  }) => {
    await mockAutomationData(authenticatedPage);
    await authenticatedPage.goto(brandPath(APP_ROUTES.MESSAGES.OUTREACH_NEW));

    await expect(authenticatedPage).toHaveURL(/messages\/outreach\/new/);
    await expect(
      authenticatedPage.getByRole('heading', { name: /Platform & Type/i }),
    ).toBeVisible();
  });

  test('runs page shows run history', async ({ authenticatedPage }) => {
    await mockAutomationData(authenticatedPage);
    await authenticatedPage.goto(
      brandPath(`${APP_ROUTES.AUTOMATION.RUNS}?view=runs`),
      {
        waitUntil: 'domcontentloaded',
      },
    );

    await expect(authenticatedPage).toHaveURL(/automation\/runs/);
    await expect(pageIdentity(authenticatedPage, 'Runs')).toBeVisible();
    await expect(
      authenticatedPage.getByRole('heading', {
        exact: true,
        name: 'Recent runs',
      }),
    ).toBeVisible();
  });

  test('workflows page shows workflow list', async ({ authenticatedPage }) => {
    await mockWorkflowCrud(authenticatedPage, []);
    await mockWorkflowExecutions(authenticatedPage, []);
    await mockWorkflowTemplates(authenticatedPage, []);

    await authenticatedPage.goto(brandPath(APP_ROUTES.AUTOMATION.WORKFLOWS), {
      waitUntil: 'domcontentloaded',
    });

    await expect(authenticatedPage).toHaveURL(/automation\/workflows/);
    await expect(pageIdentity(authenticatedPage, 'Workflows')).toBeVisible();
    await expect(
      authenticatedPage.getByRole('heading', {
        exact: true,
        name: 'No workflows yet',
      }),
    ).toBeVisible();
  });

  test('workflows/new shows workflow creation', async ({
    authenticatedPage,
  }) => {
    await mockWorkflowCrud(authenticatedPage, []);
    await mockWorkflowExecutions(authenticatedPage, []);
    await mockWorkflowTemplates(authenticatedPage, []);

    await authenticatedPage.goto(
      brandPath(APP_ROUTES.AUTOMATION.WORKFLOWS_NEW),
      {
        waitUntil: 'domcontentloaded',
      },
    );

    await expect(authenticatedPage).toHaveURL(/automation\/workflows\/new/);
    await expect(
      pageIdentity(authenticatedPage, 'Untitled Workflow'),
    ).toBeVisible();
    await expect(authenticatedPage.getByTestId('rf__wrapper')).toBeVisible();
    // The agent sits in the right panel, opened from the topbar.
    const agentToggle = authenticatedPage.getByTestId(
      'topbar-agent-dock-toggle',
    );
    await expect(agentToggle).toBeVisible();
    if ((await agentToggle.getAttribute('aria-expanded')) !== 'true') {
      await agentToggle.click();
    }
    await expect(
      authenticatedPage.getByTestId('agent-dock').getByRole('heading', {
        exact: true,
        name: 'What do you want to do?',
      }),
    ).toBeInViewport();
  });

  test('automation/templates shows template gallery', async ({
    authenticatedPage,
  }) => {
    await mockWorkflowCrud(authenticatedPage, []);
    await mockWorkflowExecutions(authenticatedPage, []);
    await mockWorkflowTemplates(authenticatedPage, []);

    await authenticatedPage.goto(brandPath(WORKFLOW_TEMPLATES_ROUTE), {
      waitUntil: 'domcontentloaded',
    });

    await expect(authenticatedPage).toHaveURL(
      /automation\/workflows\/templates/,
    );
    // Templates is a view of the Workflows page, linked from its header.
    await expect(pageIdentity(authenticatedPage, 'Workflows')).toBeVisible();
    await expect(
      authenticatedPage
        .getByTestId('page-header')
        .getByRole('link', { exact: true, name: 'Templates' }),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('heading', {
        exact: true,
        name: 'No workflow templates are available yet.',
      }),
    ).toBeVisible();
  });
});

test.describe('Agents — Sub-Sections — unauthenticated', () => {
  test('unauthenticated user is redirected from agents routes', async ({
    unauthenticatedPage,
  }) => {
    skipIfPlaywrightAuthBypassed();
    await unauthenticatedPage.goto(APP_ROUTES.AUTOMATION.CAMPAIGNS, {
      waitUntil: 'domcontentloaded',
    });
    await unauthenticatedPage.waitForURL(/\/login/, {
      timeout: 15000,
    });
    expect(unauthenticatedPage.url()).toMatch(/\/login/);
  });

  test('unauthenticated user is redirected from outreach sequence routes', async ({
    unauthenticatedPage,
  }) => {
    skipIfPlaywrightAuthBypassed();
    await unauthenticatedPage.goto(APP_ROUTES.MESSAGES.OUTREACH);

    await unauthenticatedPage.waitForURL(/\/login/, {
      timeout: 15000,
    });
    expect(unauthenticatedPage.url()).toMatch(/\/login/);
  });
});
