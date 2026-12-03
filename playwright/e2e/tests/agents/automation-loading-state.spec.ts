import type { Page, Route } from '@playwright/test';
import { expect, firstVisitTest, test } from '../../fixtures/auth.fixture';
import { expectHeldList } from '../../utils/held-list-read';

/**
 * A collection page must show its skeleton until the list read settles. The
 * empty state and the header action both mean "the list is known to be
 * empty / known to have rows", so neither may appear while the read is open.
 */

const BRAND_BASE = '/test-org/brand-1/automation';

async function holdListUntilReleased(
  page: Page,
  pattern: string,
): Promise<() => void> {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });

  await page.route(pattern, async (route: Route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    await gate;
    await route.fulfill({
      body: JSON.stringify({
        data: [],
        meta: { page: 1, pageSize: 0, totalCount: 0 },
      }),
      contentType: 'application/json',
      status: 200,
    });
  });

  return release;
}

test.describe('Automation — loading state', () => {
  test.setTimeout(90_000);

  test('programs show a skeleton, not the empty state or New Program, until the list loads', async ({
    authenticatedPage,
  }) => {
    const release = await holdListUntilReleased(
      authenticatedPage,
      '**/agent-campaigns**',
    );

    await authenticatedPage.goto(`${BRAND_BASE}/campaigns`, {
      waitUntil: 'domcontentloaded',
    });

    await expect(authenticatedPage.getByTestId('campaign-all')).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await expect(authenticatedPage.getByText('No programs yet')).toHaveCount(0);
    await expect(
      authenticatedPage.getByRole('link', { name: 'New Program' }),
    ).toHaveCount(0);

    release();

    await expect(authenticatedPage.getByText('No programs yet')).toBeVisible();
  });

  test('agents show a skeleton, not the empty state or Add agent, until the list loads', async ({
    authenticatedPage,
  }) => {
    const release = await holdListUntilReleased(
      authenticatedPage,
      '**/agent-strategies**',
    );

    await authenticatedPage.goto(`${BRAND_BASE}/agents`, {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      authenticatedPage.getByTestId('agent-hub-section-all'),
    ).toHaveAttribute('aria-busy', 'true');
    await expect(authenticatedPage.getByText('No agents yet')).toHaveCount(0);
    await expect(
      authenticatedPage.getByRole('button', { exact: true, name: 'Add agent' }),
    ).toHaveCount(0);

    release();

    await expect(authenticatedPage.getByText('No agents yet')).toBeVisible();
  });
});

firstVisitTest(
  'content plans wait for the first page before offering Generate plan',
  async ({ authenticatedPage: page }) => {
    await expectHeldList(page, {
      action: page.getByRole('button', { name: 'Generate plan now' }),
      empty: page.getByText('No plans yet', { exact: true }),
      endpoint: '/brands/brand-1/content/plans',
      loading: page.getByTestId('skeleton-table').first(),
      path: `${BRAND_BASE}/overview`,
      response: { data: [], meta: { page: 1, totalCount: 0 } },
    });
  },
);
