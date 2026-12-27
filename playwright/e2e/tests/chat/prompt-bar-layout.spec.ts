import type { Locator, Page } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import { AgentPage } from '../../pages/agent.page';
import { turnOnModelPicker } from '../../utils/generation-setup';

/**
 * One prompt bar everywhere (#7778): the left group ends with the `+` that adds
 * context. The right group is the setup picker, then submit. Every icon-only
 * control is the same 32px box with its glyph centred, on one shared
 * centre line.
 */

async function mockAgentShell(page: Page): Promise<void> {
  await page.route('**/agent/credits', async (route) => {
    await route.fulfill({
      body: JSON.stringify({ balance: 120, modelCosts: { 'gpt-5-mini': 2 } }),
      contentType: 'application/json',
      status: 200,
    });
  });
  await page.route('**/runs/active', async (route) => {
    await route.fulfill({
      body: JSON.stringify({ data: [] }),
      contentType: 'application/json',
      status: 200,
    });
  });
  await page.route(/\/threads(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    await route.fulfill({
      body: JSON.stringify({
        data: [],
        meta: { page: 1, pageSize: 0, totalCount: 0 },
      }),
      contentType: 'application/json',
      status: 200,
    });
  });
}

function toolbarGroups(page: Page): { left: Locator; right: Locator } {
  const toolbar = page.getByTestId('prompt-bar-toolbar').first();
  const left = toolbar.locator('[data-prompt-bar-leading]');
  return { left, right: left.locator('xpath=following-sibling::*[1]') };
}

async function buttonNames(group: Locator): Promise<(string | null)[]> {
  return group
    .locator('button')
    .evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute('aria-label')),
    );
}

test.describe('Agent prompt bar', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockAgentShell(authenticatedPage);
  });

  test('has no manual Enhance prompt button and keeps Add context last on the left', async ({
    authenticatedPage,
  }) => {
    const agentPage = new AgentPage(authenticatedPage);
    await agentPage.goto();
    await agentPage.chatInput.click();
    await agentPage.chatInput.pressSequentially('Plan next week');

    const { left, right } = toolbarGroups(authenticatedPage);
    const leftNames = await buttonNames(left);
    expect(leftNames.at(-1)).toBe('Add context');
    expect(leftNames).not.toContain('Enhance prompt');

    const rightNames = await buttonNames(right);
    expect(rightNames).not.toContain('Enhance prompt');
    expect(rightNames).not.toContain('Add context');
  });

  test('centres every icon-only control in an equal box on one centre line', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 800, width: 760 });
    const agentPage = new AgentPage(authenticatedPage);
    await authenticatedPage.goto(agentPage.url, {
      waitUntil: 'domcontentloaded',
    });
    await agentPage.waitForPageLoad();
    await agentPage.chatInput.click();
    await agentPage.chatInput.pressSequentially('Plan next week');

    const toolbar = authenticatedPage.getByTestId('prompt-bar-toolbar').first();
    const metrics = await toolbar.locator('button').evaluateAll((buttons) =>
      buttons
        // innerText skips the labels a collapsed chip hides with display: none.
        .filter((button) => (button as HTMLElement).innerText.trim() === '')
        .map((button) => {
          const box = button.getBoundingClientRect();
          const glyph = button.querySelector('svg')?.getBoundingClientRect();
          return {
            glyphCenterX: glyph ? glyph.x + glyph.width / 2 : null,
            glyphCenterY: glyph ? glyph.y + glyph.height / 2 : null,
            glyphSize: glyph ? Math.round(glyph.width) : null,
            height: Math.round(box.height),
            label: button.getAttribute('aria-label'),
            width: Math.round(box.width),
            x: box.x + box.width / 2,
            y: box.y + box.height / 2,
          };
        }),
    );

    expect(metrics.length).toBeGreaterThan(1);
    const [first] = metrics;
    for (const control of metrics) {
      expect(control.label).toBeTruthy();
      expect(control.width).toBe(32);
      expect(control.height).toBe(32);
      expect(control.glyphSize).toBe(14);
      expect(Math.abs((control.glyphCenterX ?? 0) - control.x)).toBeLessThan(
        0.75,
      );
      expect(Math.abs((control.glyphCenterY ?? 0) - control.y)).toBeLessThan(
        0.75,
      );
      expect(Math.abs(control.y - first.y)).toBeLessThan(0.75);
    }
  });

  test('offers only Add context, and no Agent mode picker', async ({
    authenticatedPage,
  }) => {
    const agentPage = new AgentPage(authenticatedPage);
    await agentPage.goto();

    await expect(agentPage.chatInput).toBeVisible();
    await expect(
      authenticatedPage.getByRole('button', { name: /^Agent mode/ }),
    ).toHaveCount(0);
    const { left } = toolbarGroups(authenticatedPage);
    expect(await buttonNames(left)).toEqual(['Add context']);
  });

  test('offers the conversation results next to submit to someone who chooses models', async ({
    authenticatedPage,
  }) => {
    await turnOnModelPicker(authenticatedPage);
    const agentPage = new AgentPage(authenticatedPage);
    await agentPage.goto();

    await expect(agentPage.chatInput).toBeVisible();
    const { left, right } = toolbarGroups(authenticatedPage);
    expect(await buttonNames(left)).toEqual(['Add context']);
    expect((await buttonNames(right))[0]).toBe(
      'Results for this conversation: Auto',
    );
  });
});
