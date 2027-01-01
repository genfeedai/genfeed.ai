import { expect, test } from '../../fixtures/website.fixture';

const useCasePages = [
  { name: 'AI Influencers', path: '/use-cases/ai-influencers' },
  { name: 'Creators', path: '/use-cases/creators' },
  { name: 'Agencies', path: '/use-cases/agencies' },
  { name: 'E-commerce', path: '/use-cases/ecommerce' },
  { name: 'Marketers', path: '/use-cases/marketers' },
  { name: 'Founders', path: '/use-cases/founders' },
];

test.describe('Website Use Case Pages', () => {
  for (const { path, name } of useCasePages) {
    test(`${name} page loads and has content`, async ({ page }) => {
      const response = await page.goto(path, {
        waitUntil: 'domcontentloaded',
      });
      expect(response?.status()).toBe(200);
      const heading = page.getByRole('heading', { level: 1 });
      await expect(heading).toBeVisible({ timeout: 10_000 });
      await expect(heading).not.toHaveText(/page not found/i);
    });

    test(`${name} page has a CTA`, async ({ page }) => {
      await page.goto(path, {
        waitUntil: 'domcontentloaded',
      });
      await expect(
        page.getByRole('link', { name: /start creating/i }).first(),
      ).toBeVisible({ timeout: 10_000 });
    });
  }
});
