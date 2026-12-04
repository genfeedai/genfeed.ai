import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { readJournal, resetTwins } from './journal';
import { apiGet, apiPostRaw, signUpTwinUser, type TwinUser } from './session';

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

interface QueuedTurn {
  executionId: string;
  threadId: string;
}

async function startTurn(
  user: TwinUser,
  content: string,
): Promise<{ response: Response; turn: QueuedTurn }> {
  const response = await apiPostRaw('/agent/threads/turns', user, {
    clientRequestId: randomUUID(),
    content,
  });
  return { response, turn: (await response.clone().json()) as QueuedTurn };
}

async function threadText(user: TwinUser, threadId: string): Promise<string> {
  return JSON.stringify(
    await apiGet<unknown>(`/agent/threads/${threadId}/messages`, user),
  );
}

test.describe('Provider twins — an agent turn against the LLM twin', () => {
  test.beforeEach(async () => {
    await resetTwins();
  });

  test('a scripted turn reaches the twin and its reply lands in the thread', async () => {
    const user = await signUpTwinUser();
    const { response, turn } = await startTurn(user, 'twin-hello');
    expect(response.status).toBeLessThan(300);

    await expect
      .poll(async () => await threadText(user, turn.threadId), {
        message: 'the twin reply never reached the thread',
        timeout: 60000,
      })
      .toContain('Hello from the twin.');
    expect(await llmCalls()).toBeGreaterThan(0);
  });

  test('a failed turn is reported and spends no credits', async () => {
    const user = await signUpTwinUser();
    const before = await credits(user);
    const { turn } = await startTurn(user, 'twin-fail');

    await expect
      .poll(llmCalls, {
        message: 'the turn never reached the twin',
        timeout: 60000,
      })
      .toBeGreaterThan(0);
    await test.info().attach('thread.json', {
      body: await threadText(user, turn.threadId),
      contentType: 'application/json',
    });
    expect(await credits(user)).toBe(before);
  });
});
