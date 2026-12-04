import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { APP_ROUTES } from '../../../../packages/contracts/src/constants/routes.constant';
import { fakePassword } from '../../../../packages/utils/test-secrets/fake-secrets';
import { readJournal } from './journal';
import { waitForSignUpWindow } from './session';

test.describe('Provider twins — sign up against the real stack', () => {
  test('a visitor creates an account and no provider call escapes the twins', async ({
    page,
  }, testInfo) => {
    // The Stripe twin keeps its ids across a run because the database does, so
    // the journal is read from where this test started, not reset.
    const seen = (await readJournal()).length;
    await waitForSignUpWindow();
    await page.goto(APP_ROUTES.SIGN_UP, { waitUntil: 'domcontentloaded' });
    await page.getByRole('link', { name: 'Email & password' }).click();
    await expect(page).toHaveURL(/\/sign-up\/password(?:\?|$)/);

    await page.getByRole('textbox', { name: /^Name/ }).fill('Twin Signup');
    await page
      .getByRole('textbox', { name: /^Email/ })
      .fill(`twin-signup-${randomUUID()}@example.com`);
    await page.getByLabel(/^Password/).fill(fakePassword());
    await page.getByRole('button', { name: 'Create account' }).click();

    await expect(page).toHaveURL(/\/onboarding(?:\/|\?|$)/);

    const journal = (await readJournal()).slice(seen);
    await testInfo.attach('twin-journal.json', {
      body: JSON.stringify(journal, null, 2),
      contentType: 'application/json',
    });

    // Strict mode: a host no twin serves answers 599. Any such call is a
    // provider the stack reached without a twin, so the run is red.
    const unmatched = journal
      .filter((entry) => entry.twin === null)
      .map((entry) => `${entry.method} ${entry.host}${entry.path}`);
    expect(unmatched).toEqual([]);
  });
});
