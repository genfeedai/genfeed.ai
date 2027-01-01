import { expect, test } from '../../fixtures/website.fixture';

test.describe('Website Pricing Page', () => {
  test('loads and displays pricing plans', async ({ page }) => {
    await page.goto('/pricing', {
      waitUntil: 'domcontentloaded',
    });
    // Should have a heading mentioning pricing
    const heading = page.getByRole('heading', { level: 1 }).first();
    await expect(heading).toBeVisible({ timeout: 10_000 });
  });

  test('displays the subscription plan cards from $19', async ({ page }) => {
    await page.goto('/pricing', {
      waitUntil: 'domcontentloaded',
    });
    // Each paid plan ends in a "Start <plan>" link to sign up.
    for (const plan of ['Creator', 'Pro', 'Team', 'Scale']) {
      await expect(
        page.getByRole('link', { name: new RegExp(`^start ${plan}$`, 'i') }),
      ).toBeVisible({ timeout: 10_000 });
    }
  });

  test('Creator is the $19 entry plan without bring-your-own-key', async ({
    page,
  }) => {
    await page.goto('/pricing', {
      waitUntil: 'domcontentloaded',
    });
    const card = page.getByLabel('Creator', { exact: true });
    await expect(card).toBeVisible({ timeout: 10_000 });
    await expect(card).toContainText('$19');
    await expect(card).toContainText('1,900 credits included');
    await expect(card).not.toContainText(/bring your own key/i);
    await expect(
      card.getByRole('link', { name: 'Start Creator' }),
    ).toHaveAttribute('href', /plan=creator/);
  });

  test('page has correct meta title', async ({ page }) => {
    await page.goto('/pricing', {
      waitUntil: 'domcontentloaded',
    });
    const title = await page.title();
    expect(title.toLowerCase()).toContain('pricing');
  });

  test('sells Done with you from $999 a month on a booked call', async ({
    page,
  }) => {
    await page.goto('/pricing', {
      waitUntil: 'domcontentloaded',
    });
    const card = page.getByLabel('Done with you');
    await expect(card).toBeVisible({ timeout: 10_000 });
    await expect(card).toContainText('$999');
    await expect(card).toContainText('3-month minimum');
    await expect(card.getByRole('link', { name: 'Book a call' })).toBeVisible();
    // The service is not a plan: no checkout button and no compare column.
    await expect(card.getByRole('link', { name: /^start /i })).toHaveCount(0);
    await expect(
      page.getByRole('columnheader', { name: 'Done with you' }),
    ).toHaveCount(0);
  });

  test('no longer shows the previous service offer', async ({ page }) => {
    await page.goto('/pricing', {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByText('$2,500')).toHaveCount(0);
    await expect(page.getByText(/performance fee/i)).toHaveCount(0);
  });
});
