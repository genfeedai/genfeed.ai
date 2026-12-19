import { expect, test } from '../../fixtures/auth.fixture';
import {
  assertRouteRenders,
  expectNoErrorOverlay,
  tryClick,
} from '../../utils/route-assertions';

const AGENT_BASE = '/test-org/~/agent';

const AGENT_ROUTES = [
  AGENT_BASE,
  `${AGENT_BASE}/new`,
  `${AGENT_BASE}/thread-1`,
];

test.describe('Agent surface', () => {
  test.setTimeout(90_000);

  test('org-scoped agent routes render under the authenticated shell', async ({
    authenticatedPage,
  }) => {
    for (const route of AGENT_ROUTES) {
      await test.step(route, async () => {
        await assertRouteRenders(authenticatedPage, route);
        await expect(authenticatedPage).toHaveURL(/\/test-org\/~\/agent/);
        await expectNoErrorOverlay(authenticatedPage);
      });
    }
  });

  test('new agent route exposes the conversation entry controls', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(authenticatedPage, `${AGENT_BASE}/new`);

    await tryClick(authenticatedPage, 'button:has-text("Plan")');
    await tryClick(authenticatedPage, 'button:has-text("Reference")');

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('journey mission cards fit a phone screen', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 844, width: 390 });
    await assertRouteRenders(authenticatedPage, `${AGENT_BASE}/journey`);

    // The first mission carries the most badges, so it is the widest.
    const badge = authenticatedPage.getByText('Recommended next');
    await expect(badge).toBeVisible();

    // The shell clips overflow, so measure the content, not the page scroll.
    const overflowing = await authenticatedPage
      .getByRole('main')
      .locator('h2, p, a, span')
      .evaluateAll((nodes) =>
        nodes
          .filter(
            (node) =>
              node.checkVisibility() &&
              node.getBoundingClientRect().right > window.innerWidth,
          )
          .map((node) => node.textContent),
      );
    expect(overflowing).toEqual([]);
  });
});
