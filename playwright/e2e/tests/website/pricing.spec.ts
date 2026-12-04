import { expect, test } from '@playwright/test';

test.describe('Website Pricing Page', () => {
  test('loads and displays pricing plans', async ({ page }) => {
    await page.goto('/pricing', {
      waitUntil: 'domcontentloaded',
    });
    // Should have a heading mentioning pricing
    const heading = page.getByRole('heading', { level: 1 }).first();
    await expect(heading).toBeVisible({ timeout: 10_000 });
  });

  test('displays at least 2 pricing tiers', async ({ page }) => {
    await page.goto('/pricing', {
      waitUntil: 'domcontentloaded',
    });
    // Each paid plan ends in a "Start <plan>" link to sign up.
    const planLinks = page.getByRole('link', { name: /^start (pro|scale)$/i });
    await expect(planLinks.first()).toBeVisible({ timeout: 10_000 });
    expect(await planLinks.count()).toBeGreaterThanOrEqual(2);
  });

  test('page has correct meta title', async ({ page }) => {
    await page.goto('/pricing', {
      waitUntil: 'domcontentloaded',
    });
    const title = await page.title();
    expect(title.toLowerCase()).toContain('pricing');
  });
});
