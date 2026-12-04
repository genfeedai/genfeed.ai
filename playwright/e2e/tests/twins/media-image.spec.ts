import { expect, test } from '@playwright/test';
import { readJournal } from './journal';
import { apiPostRaw, signUpTwinUser } from './session';
import { buyPlan } from './stripe';

test.describe('Provider twins — an image through the async media twin', () => {
  test('explore', async () => {
    const user = await signUpTwinUser();
    await buyPlan(user);
    const seen = (await readJournal()).length;
    const response = await apiPostRaw('/images', user, {
      autoSelectModel: true,
      text: 'a red apple on a table',
    });
    const body = (await response.text()).slice(0, 1200);
    await expect
      .poll(async () => (await readJournal()).length, { timeout: 20000 })
      .toBeGreaterThan(seen);
    const journal = (await readJournal())
      .slice(seen)
      .map(
        (entry) =>
          `${entry.twin ?? 'NONE'} ${entry.method} ${entry.host}${entry.path} ${entry.status}`,
      );
    expect(`${response.status}\n${body}\n${journal.join('\n')}`).toBe('');
  });
});
