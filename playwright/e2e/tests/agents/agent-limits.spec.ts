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

async function openAgent(page: Page): Promise<void> {
  await page.route('**/agent-strategies/agent-1', async (route) => {
    await route.fulfill({
      body: JSON.stringify({
        data: { attributes: AGENT, id: 'agent-1', type: 'agent-strategies' },
      }),
      contentType: 'application/json',
    });
  });
  await page.goto('/test-org/brand-1/automation/agents/agent-1', {
    waitUntil: 'domcontentloaded',
  });
}

test.describe('Agent limits', () => {
  test.setTimeout(90_000);

  for (const [name, viewport] of [
    ['desktop', { height: 1000, width: 1440 }],
    ['phone', { height: 844, width: 390 }],
  ] as const) {
    test(`the agent page shows every limit on a ${name}`, async ({
      authenticatedPage: page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      await openAgent(page);

      const limits = page.getByTestId('agent-limits');
      await expect(limits).toContainText('Every day');
      await expect(limits).toContainText('Posts a week7');
      await expect(limits).toContainText('Posts a day1');
      await expect(limits).toContainText('Spending a day$1');
      await expect(limits).toContainText('Spending a week$7');

      await page.screenshot({
        path: testInfo.outputPath(`limits-${name}.png`),
      });
    });
  }
});
