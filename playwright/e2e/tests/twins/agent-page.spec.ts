import { expect, test } from '@playwright/test';
import { APP_ROUTES } from '../../../../packages/contracts/src/constants/routes.constant';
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

    await page.goto(APP_ROUTES.AGENT.ROOT, { waitUntil: 'domcontentloaded' });
    // The threads panel has a search textbox that can mount before the
    // composer's editor; name the composer by its shell so the text never
    // lands in the search box.
    const shell = page.getByTestId('agent-chat-input-shell');
    const composer = shell.locator('[contenteditable="true"]');
    await composer.click();
    await composer.fill('twin-hello');
    await shell.getByRole('button', { name: 'Send message' }).click();

    await expect(page.getByText('Hello from the twin.').first()).toBeVisible({
      timeout: 60000,
    });
  });
});
