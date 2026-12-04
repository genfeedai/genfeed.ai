import { expect, test } from '@playwright/test';
import { readJournal } from './journal';
import { apiGet, apiPostRaw, signUpTwinUser } from './session';
import { buyPlan } from './stripe';

test.describe('Provider twins — an image through the async media twin', () => {
  test('explore', async () => {
    test.setTimeout(120_000);
    const user = await signUpTwinUser();
    await buyPlan(user);
    const seen = (await readJournal()).length;
    const response = await apiPostRaw('/images', user, {
      autoSelectModel: true,
      text: 'a red apple on a table',
    });
    const created = (await response.json()) as { data: { id: string } };
    const id = created.data.id;
    let last = '';
    await expect
      .poll(
        async () => {
          const body = JSON.stringify(await apiGet(`/images/${id}`, user));
          last = body;
          return /"status":"(generated|failed)"/u.test(body);
        },
        { timeout: 60_000 },
      )
      .toBe(true)
      .catch(() => undefined);
    const journal = (await readJournal())
      .slice(seen)
      .map(
        (entry) =>
          `${entry.twin ?? 'NONE'} ${entry.method} ${entry.host}${entry.path} ${entry.status}`,
      );
    const attributes = last.match(
      /"status":"[a-z]+"|"url":"[^"]*"|"error[^,]*/gu,
    );
    expect(
      `${(attributes ?? []).join(' ')}\n${last.slice(0, 600)}\n${journal.join('\n')}`,
    ).toBe('');
  });
});
