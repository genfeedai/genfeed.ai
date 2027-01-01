import { expect, test } from '../../fixtures/website.fixture';

test.describe('Website Done with you page', () => {
  test('offers a booked call and no self-serve plan', async ({ page }) => {
    await page.goto('/done-with-you', {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByRole('heading', { level: 1 }).first()).toContainText(
      'content with you',
      { timeout: 10_000 },
    );
    await expect(page.getByText('From $999/month').first()).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Book a call' }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Start creating' }),
    ).toHaveCount(0);
  });

  test('is a hard cut from the old route', async ({ page }) => {
    const response = await page.goto('/done-for-you', {
      waitUntil: 'domcontentloaded',
    });
    expect(response?.status()).toBe(404);
  });
});
