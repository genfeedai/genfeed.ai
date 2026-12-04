import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { readJournal, resetTwins } from './journal';
import {
  apiGet,
  apiPost,
  apiPostRaw,
  signUpTwinUser,
  type TwinUser,
} from './session';

const LLM_HOST = 'openrouter.ai';

async function credits(user: TwinUser): Promise<number> {
  const response = await apiGet<{ data: { total: number } }>(
    '/subscriptions/current/credits',
    user,
  );
  return response.data.total;
}

async function llmCalls(): Promise<number> {
  return (await readJournal({ host: LLM_HOST, twin: 'llm' })).length;
}

test.describe('Provider twins — an agent turn against the LLM twin', () => {
  test.beforeEach(async () => {
    await resetTwins();
  });

  test('a scripted turn reaches the twin and its reply comes back', async () => {
    const user = await signUpTwinUser();

    const turn = await apiPost<unknown>('/agent/threads/turns', user, {
      clientRequestId: randomUUID(),
      content: 'twin-hello',
    });
    await test.info().attach('turn.json', {
      body: JSON.stringify(turn, null, 2),
      contentType: 'application/json',
    });

    expect(
      await llmCalls(),
      JSON.stringify(turn).slice(0, 1500),
    ).toBeGreaterThan(0);
    expect(JSON.stringify(turn)).toContain('Hello from the twin.');
  });

  test('a failed turn is reported and spends no credits', async () => {
    const user = await signUpTwinUser();
    const before = await credits(user);

    const response = await apiPostRaw('/agent/threads/turns', user, {
      clientRequestId: randomUUID(),
      content: 'twin-fail',
    });
    await test.info().attach('failed-turn.txt', {
      body: `${response.status}\n${await response.text()}`,
      contentType: 'text/plain',
    });

    expect(
      await llmCalls(),
      `${response.status} ${await response.clone().text()}`.slice(0, 1500),
    ).toBeGreaterThan(0);
    expect(await credits(user)).toBe(before);
  });
});
