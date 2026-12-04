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

/** Adds rules to the LLM twin's script; the trigger words stay. */
async function scriptLlm(rules: unknown[]): Promise<void> {
  const twin = await twinRequest();
  const response = await twin.put(`https://${LLM_HOST}/__twin/script`, {
    data: { rules },
  });
  expect(response.ok()).toBe(true);
  await twin.dispose();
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

  test('a tool call from the model runs and its result shows in the thread', async () => {
    await scriptLlm([
      {
        id: 'brands-call',
        match: {
          hasToolResult: false,
          textContains: 'twin-brands',
          tool: 'get_brands',
        },
        reply: [{ arguments: {}, name: 'get_brands', type: 'tool_call' }],
      },
      {
        id: 'brands-done',
        match: { hasToolResult: true, textContains: 'twin-brands' },
        reply: [{ text: 'Your brands are listed above.', type: 'text' }],
      },
    ]);
    const user = await signUpTwinUser();
    await buyPlan(user);
    const { turn } = await startTurn(user, 'twin-brands');

    await expect
      .poll(async () => await threadText(user, turn.threadId), {
        message: 'the tool result and final reply never reached the thread',
        timeout: 60000,
      })
      .toContain('Your brands are listed above.');
    expect(await threadText(user, turn.threadId)).toContain('get_brands');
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
    const before = (await credits(user)).total;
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
    // The twin still lists the held call as pending: Stop does not abort the
    // model request yet (#12227). What a person sees is checked here.
    expect((await credits(user)).total).toBe(before);
  });
});
