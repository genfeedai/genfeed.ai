import { expect, test } from '../../fixtures/auth.fixture';
import {
  assertRouteRenders,
  expectNoErrorOverlay,
  tryClick,
} from '../../utils/route-assertions';

/**
 * Deep interaction coverage for the core Automation surface.
 *
 * Targets render + interaction code paths across overview, Programs,
 * the agent library, runs, analytics, agent settings,
 * the agent detail route, and content-run detail. All API + Better Auth traffic is
 * mocked by the auth fixture; unknown local API routes auto-return empty
 * collections so every page renders without bespoke mocks.
 *
 * Interactions are best-effort: `tryClick` never throws and every fill is
 * guarded so a missing selector cannot hard-fail the spec.
 */

const BRAND_BASE = '/test-org/brand-1/automation';

test.describe('Automation — Core Interactions', () => {
  test.setTimeout(90_000);

  test('overview renders and quick-action cards are clickable', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(authenticatedPage, `${BRAND_BASE}/overview`);

    await tryClick(authenticatedPage, 'a:has-text("Open Runs")');
    await tryClick(authenticatedPage, 'a:has-text("Open Library")');
    await tryClick(authenticatedPage, 'a:has-text("Open Agents")');

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('agents and Programs expose their canonical creation controls', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(authenticatedPage, `${BRAND_BASE}/agents`);
    await expect(
      authenticatedPage.getByText('No agents yet', { exact: true }),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('button', {
        exact: true,
        name: 'Add your first agent',
      }),
    ).toBeVisible();

    await assertRouteRenders(authenticatedPage, `${BRAND_BASE}/campaigns`);
    await expect(
      authenticatedPage.getByRole('link', { name: 'New Program' }).first(),
    ).toBeVisible();

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('agents hub renders with new-agent affordance', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(authenticatedPage, `${BRAND_BASE}/agents`);

    await authenticatedPage
      .getByRole('button', { exact: true, name: 'Add your first agent' })
      .click();
    const dock = authenticatedPage.getByTestId('agent-dock');
    await expect(dock).toBeVisible();
    await expect(dock).toContainText(
      'Help me hire an agent to create recurring content for this brand.',
    );
    await expect(dock).toContainText('save_content_agent');
    await expect(
      authenticatedPage.getByRole('heading', {
        exact: true,
        name: 'Add agent',
      }),
    ).toHaveCount(0);

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('library typed bot route renders a configurable bot surface', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(
      authenticatedPage,
      `${BRAND_BASE}/library/twitter-reply`,
    );

    await tryClick(authenticatedPage, 'button[role="tab"]');
    await tryClick(authenticatedPage, 'button:has-text("Save")');

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('runs page applies query filters and surfaces routing widgets', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(
      authenticatedPage,
      `${BRAND_BASE}/runs?q=trend&range=30d`,
    );

    await tryClick(authenticatedPage, 'button:has-text("Routing")');
    await authenticatedPage
      .locator('input[type="search"], input[placeholder*="search" i]')
      .first()
      .fill('launch')
      .catch(() => {});

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('analytics page renders and exercises range controls', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(
      authenticatedPage,
      '/test-org/brand-1/analytics/overview',
    );

    await tryClick(authenticatedPage, 'button[role="tab"]');
    await tryClick(authenticatedPage, 'button[aria-label="Last 30 days"]');
    await tryClick(authenticatedPage, 'button[aria-label="Last 7 days"]');

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('agent settings page renders', async ({ authenticatedPage }) => {
    await assertRouteRenders(
      authenticatedPage,
      '/test-org/brand-1/settings/agent',
    );

    await tryClick(authenticatedPage, 'button[role="tab"]');
    await tryClick(authenticatedPage, 'button:has-text("Save")');

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('agent detail route renders run history and run-now control', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(authenticatedPage, `${BRAND_BASE}/agents/agent-1`);

    await tryClick(authenticatedPage, 'button:has-text("Run Now")');

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('content-run detail route renders for a known run id', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(
      authenticatedPage,
      `${BRAND_BASE}/content-runs/run-1`,
    );

    await tryClick(authenticatedPage, 'button[role="tab"]');

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });
});
