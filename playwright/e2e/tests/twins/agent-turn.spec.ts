import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { readJournal } from './journal';
import {
  apiGet,
  apiPatch,
  apiPostRaw,
  signUpTwinUser,
  type TwinUser,
} from './session';
import { buyPlan, credits, twinRequest } from './stripe';

const LLM_HOST = 'openrouter.ai';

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

async function runsText(user: TwinUser): Promise<string> {
  return JSON.stringify(await apiGet<unknown>('/agent/runs', user));
}

async function threadText(user: TwinUser, threadId: string): Promise<string> {
  return JSON.stringify(
    await apiGet<unknown>(`/agent/threads/${threadId}/messages`, user),
  );
}

test.describe('Provider twins — an agent turn against the LLM twin', () => {
  test('a scripted turn reaches the twin and its reply lands in the thread', async () => {
    const user = await signUpTwinUser();
    await buyPlan(user);
    const callsBefore = await llmCalls();
    const { response, turn } = await startTurn(user, 'twin-hello');
    expect(response.status).toBeLessThan(300);

    await expect
      .poll(async () => await threadText(user, turn.threadId), {
        message: 'the twin reply never reached the thread',
        timeout: 60000,
      })
      .toContain('Hello from the twin.');
    expect(await llmCalls()).toBeGreaterThan(callsBefore);
  });

  test('a failed turn is reported and spends no credits', async () => {
    const user = await signUpTwinUser();
    await buyPlan(user);
    const before = (await credits(user)).total;
    const callsBefore = await llmCalls();
    const { turn } = await startTurn(user, 'twin-fail');

    await expect
      .poll(llmCalls, {
        message: 'the turn never reached the twin',
        timeout: 60000,
      })
      .toBeGreaterThan(callsBefore);
    await expect
      .poll(async () => await runsText(user), {
        message: 'the failed turn was not reported as a failed run',
        timeout: 60000,
      })
      .toContain('failed');
    expect((await credits(user)).total).toBe(before);
  });

  test('Stop cancels a turn the twin is holding', async () => {
    const user = await signUpTwinUser();
    await buyPlan(user);
    const callsBefore = await llmCalls();
    const { turn } = await startTurn(user, 'twin-hold');

    await expect
      .poll(llmCalls, {
        message: 'the held turn never reached the twin',
        timeout: 60000,
      })
      .toBeGreaterThan(callsBefore);
    await apiPatch(`/agent/runs/${turn.executionId}`, user, {
      status: 'CANCELLED',
    });

    await expect
      .poll(async () => await runsText(user), {
        message: 'the run was not cancelled',
        timeout: 60000,
      })
      .toContain('cancelled');
    const twin = await twinRequest();
    await expect
      .poll(
        async () =>
          (
            (await (
              await twin.get(`https://${LLM_HOST}/__twin/calls`)
            ).json()) as { delivery?: string }[]
          ).map((call) => call.delivery),
        { message: 'the twin never saw the call dropped', timeout: 30000 },
      )
      .toContain('client_aborted');
    await twin.dispose();
  });
});
