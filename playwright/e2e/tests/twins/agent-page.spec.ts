import { expect, test } from '@playwright/test';
import { openReleasePreview } from './release';
import { signUpTwinUser } from './session';
import { buyPlan } from './stripe';

test.describe('Provider twins — the agent page against the LLM twin', () => {
  test('a person asks the agent and reads the twin reply on the page', async ({
    context,
    page,
  }) => {
    const user = await signUpTwinUser();
    await buyPlan(user);
    await openReleasePreview();
    await context.addCookies([
      {
        domain: 'localhost',
        name: user.cookie.name,
        path: '/',
        value: user.cookie.value,
      },
    ]);

    await page.goto('/agent', { waitUntil: 'domcontentloaded' });
    const composer = page.getByRole('textbox').first();
    await composer.click();
    await composer.fill('twin-hello');
    await page.getByRole('button', { name: 'Send message' }).click();

    await expect(page.getByText('Hello from the twin.').first()).toBeVisible({
      timeout: 60000,
    });
  });
});
