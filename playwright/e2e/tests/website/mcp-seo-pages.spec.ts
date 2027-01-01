import { expect, test } from '../../fixtures/website.fixture';

const pages = [
  {
    heading: 'Schedule social posts with MCP',
    path: '/mcp/schedule-social-posts',
  },
  { heading: 'Postiz alternative', path: '/vs/postiz-alternative' },
];

test.describe('Website MCP and alternative pages', () => {
  for (const { heading, path } of pages) {
    test(`${path} renders its heading and canonical`, async ({ page }) => {
      await page.goto(path, { waitUntil: 'domcontentloaded' });

      await expect(
        page.getByRole('heading', { level: 1, name: heading }),
      ).toBeVisible({ timeout: 10_000 });
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
        'href',
        `https://genfeed.ai${path}`,
      );
    });

    test(`${path} has valid JSON-LD`, async ({ page }) => {
      await page.goto(path, { waitUntil: 'domcontentloaded' });

      const blocks = await page
        .locator('script[type="application/ld+json"]')
        .allTextContents();
      expect(blocks.length).toBeGreaterThan(0);
      for (const block of blocks) {
        expect(() => JSON.parse(block)).not.toThrow();
      }
    });
  }

  test('the Postiz comparison links to the alternative page', async ({
    page,
  }) => {
    await page.goto('/vs/postiz', { waitUntil: 'domcontentloaded' });

    await expect(
      page.locator('a[href="/vs/postiz-alternative"]').first(),
    ).toBeVisible();
  });
});
