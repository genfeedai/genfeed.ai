import type { Page } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';

const AGENT = {
  agentType: 'x_content',
  autonomyMode: 'supervised',
  brandId: 'brand-1',
  consecutiveFailures: 0,
  creditsUsedThisWeek: 60,
  creditsUsedToday: 15,
  dailyCreditBudget: 100,
  isActive: false,
  label: 'X content agent',
  platforms: ['twitter'],
  postsPerWeek: 7,
  publishPolicy: { autoPublishEnabled: false },
  runFrequency: 'daily',
  runHistory: [],
  topics: ['launches'],
  weeklyCreditBudget: 700,
};

/** Serves the agent and keeps what the page saves, like the server does. */
async function openAgent(page: Page): Promise<Record<string, unknown>[]> {
  const saved: Record<string, unknown>[] = [];
  await page.route('**/agent-strategies/agent-1', async (route) => {
    if (route.request().method() === 'PATCH') {
      saved.push(route.request().postDataJSON());
    }
    await route.fulfill({
      body: JSON.stringify({
        data: {
          attributes: Object.assign({}, AGENT, ...saved),
          id: 'agent-1',
          type: 'agent-strategies',
        },
      }),
      contentType: 'application/json',
    });
  });
  await page.goto('/test-org/brand-1/automation/agents/agent-1', {
    waitUntil: 'domcontentloaded',
  });
  return saved;
}

test.describe('Agent limits', () => {
  test.setTimeout(90_000);

  for (const [name, viewport] of [
    ['desktop', { height: 1400, width: 1440 }],
    ['phone', { height: 844, width: 390 }],
  ] as const) {
    test(`a member changes the limits on a ${name}`, async ({
      authenticatedPage: page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const saved = await openAgent(page);

      const limits = page.getByTestId('agent-limits');
      const posts = limits.getByLabel('Posts a week');
      await expect(limits.getByLabel('Runs')).toHaveText('Every day');
      await expect(posts).toHaveValue('7');
      await expect(limits.getByLabel('Spending a day')).toHaveText('$1');
      await expect(limits.getByLabel('Spending a week')).toHaveText('$7');
      await limits.scrollIntoViewIfNeeded();
      await page.screenshot({
        fullPage: true,
        path: testInfo.outputPath(`limits-${name}.png`),
      });

      await posts.fill('14');
      await posts.press('Enter');
      await expect(limits).toContainText('at most 2 a day');
      await expect.poll(() => saved).toEqual([{ postsPerWeek: 14 }]);
      await expect(posts).toBeEnabled();
      await expect(posts).toHaveValue('14');

      await limits.getByLabel('Spending a week').click();
      await page.getByRole('option', { exact: true, name: '$3' }).click();
      await expect
        .poll(() => saved)
        .toEqual([{ postsPerWeek: 14 }, { weeklyCreditBudget: 300 }]);
      await expect(limits.getByLabel('Spending a week')).toHaveText('$3');
    });
  }
});
