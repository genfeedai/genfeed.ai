import { AgentOrchestratorStreamLoopService } from '@api/services/agent-orchestrator/agent-orchestrator-stream-loop.service';
import type { AgentChatContext } from '@api/services/agent-orchestrator/interfaces/agent-chat.interface';
import { mockAgentRoundCredits } from '@api-test/mocks/agent-round-credits.mocks';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import { RouterPriority } from '@genfeedai/contracts';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usesMeteredCredits: () => true,
}));

const SEED_TITLE = 'draft a launch plan for my coffee brand';

interface FakeRound {
  deltas: string[];
  toolName?: string;
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function toResponse({ deltas, toolName }: FakeRound) {
  return {
    choices: [
      {
        message: {
          content: deltas.join(''),
          role: 'assistant',
          tool_calls: toolName
            ? [
                {
                  function: { arguments: '{}', name: toolName },
                  id: 'tool-1',
                  type: 'function',
                },
              ]
            : [],
        },
      },
    ],
    id: 'reply',
    usage: { completion_tokens: 1, prompt_tokens: 1, total_tokens: 2 },
  };
}

/**
 * Runs the loop against a provider that emits each round's deltas, then holds
 * the completion open until `gate` resolves.
 */
function setup(rounds: FakeRound[], gate: Promise<void> = Promise.resolve()) {
  const execution = { status: 'RUNNING' };
  const started = deferred();
  const beforeSave = vi.fn();
  let signal: AbortSignal | undefined;
  const cancelled: string[] = [];
  const tokens: string[] = [];
  const savedMessages: Array<{ content: string }> = [];
  const completions: Array<{ content: string; threadTitle?: string }> = [];
  const failures: unknown[] = [];
  const toolRoundContents: unknown[] = [];
  const credits = mockAgentRoundCredits(execution);
  const thread = { title: SEED_TITLE };
  const remainingRounds = [...rounds];
  const nextRound = (): FakeRound => {
    const round = remainingRounds.shift();
    if (!round) throw new Error('The provider was called too many times');
    return round;
  };

  const service = new AgentOrchestratorStreamLoopService(
    { error: vi.fn(), warn: vi.fn() } as never,
    {
      calculateRoundProviderCostUsd: async () => 0.05,
      getAutoAllowedModelKeys: async () => [],
      getDefaultModelKey: async () => 'model',
      getMaximumRoundCredits: async () => 5,
      toRoundCredits: () => 5,
    } as never,
    {
      chatCompletion: async () => {
        await gate;
        return toResponse(nextRound());
      },
      streamChatCompletionAggregated: async (
        params: { signal?: AbortSignal },
        _organizationId: string,
        onToken: (delta: string) => Promise<void>,
      ) => {
        signal = params.signal;
        const round = nextRound();
        for (const delta of round.deltas) await onToken(delta);
        started.resolve();
        await gate;
        return toResponse(round);
      },
    } as never,
    {
      findOne: async () => thread,
      updateThreadMetadata: async (
        _threadId: string,
        _organizationId: string,
        metadata: { title: string },
      ) => {
        thread.title = metadata.title;
      },
    } as never,
    {
      prepareReplyWrite: async (message: { content: string }) => async () => {
        savedMessages.push(message);
      },
      addMessage: async (message: { content: string }) => {
        savedMessages.push(message);
      },
    } as never,
    credits as never,
    {
      executeToolRound: async (round: { assistantContent: unknown }) => {
        toolRoundContents.push(round.assistantContent);
        return { isCancelled: false };
      },
      finalizeKnowledgeCitations: async (content: string) => ({
        content,
        metadata: {},
      }),
      recordAgentResponseModel: async () => 'model',
    } as never,
    { isTurboRunIntent: () => false } as never,
    {
      buildMemoryEntriesForResponse: () => [],
      buildMemoryInfluenceMetadata: () => ({}),
      buildMessageHistory: () => [{ content: SEED_TITLE, role: 'user' }],
      resolveThreadMessages: async () => ({ messages: [] }),
    } as never,
    {
      buildAssistantUiActions: () => ({ suggestedActions: [], uiActions: [] }),
    } as never,
    {
      publishStreamAssistantResponse: async (response: {
        content: string;
        suppressTokenStreaming?: boolean;
      }) => {
        beforeSave();
        if (!response.suppressTokenStreaming) tokens.push(response.content);
      },
      publishStreamCancelled: async () => {
        cancelled.push(execution.status);
      },
      publishStreamCompletion: async (completion: {
        content: string;
        threadTitle?: string;
      }) => {
        completions.push(completion);
      },
      publishStreamFailure: async (failure: unknown) => {
        failures.push(failure);
      },
      publishStreamLifecycleStarted: async () => undefined,
      publishStreamToken: async ({ token }: { token: string }) => {
        tokens.push(token);
      },
    } as never,
    {
      findOne: async () => execution,
      findOneSelect: delegateFindOneSelect(),
    } as never,
    { resolve: async () => ({ mode: 'off' }) } as never,
    { isAvailableForTurn: async () => true } as never,
  );

  const run = (
    seedTitle: string | undefined = SEED_TITLE,
    budget: Pick<AgentChatContext, 'allocatedCredits' | 'creditBudget'> = {},
  ) =>
    service.runStreamLoop(
      {
        ...budget,
        executionId: 'run-1',
        organizationId: 'org-1',
        userId: 'user-1',
      },
      'thread-1',
      undefined,
      'model',
      5,
      {} as never,
      RouterPriority.BALANCED,
      [],
      undefined,
      undefined,
      seedTitle,
    );

  return {
    beforeSave,
    cancelled,
    execution,
    started: started.promise,
    get signal() {
      return signal;
    },
    completions,
    failures,
    run,
    savedMessages,
    settledAmounts: credits.settledAmounts,
    thread,
    tokens,
    toolRoundContents,
  };
}

describe('first turn of a new thread', () => {
  it('streams the reply before the completion finishes and still names the thread', async () => {
    const gate = deferred();
    const turn = setup(
      [
        {
          deltas: [
            '<thread',
            '_title>Coffee Brand',
            ' Launch</thread_title>',
            '\n\nStart with',
            ' a tasting event.',
          ],
        },
      ],
      gate.promise,
    );

    const finished = turn.run();
    await vi.waitFor(() =>
      expect(turn.tokens.join('')).toBe('Start with a tasting event.'),
    );
    expect(turn.completions).toEqual([]);

    gate.resolve();
    await finished;

    expect(turn.failures).toEqual([]);
    // Nothing is replayed once the live deltas went out.
    expect(turn.tokens.join('')).toBe('Start with a tasting event.');
    expect(turn.savedMessages[0]?.content).toBe('Start with a tasting event.');
    expect(turn.completions[0]).toMatchObject({
      content: 'Start with a tasting event.',
      threadTitle: 'Coffee Brand Launch',
    });
    expect(turn.thread.title).toBe('Coffee Brand Launch');
    expect(turn.settledAmounts).toEqual([5]);
  });

  it('names the thread from the prompt when the model skips the title', async () => {
    const turn = setup([{ deltas: ['Start with ', 'a tasting event.'] }]);

    await turn.run();

    expect(turn.tokens.join('')).toBe('Start with a tasting event.');
    expect(turn.thread.title).toBe('Launch Plan For My Coffee');
  });

  it('keeps a title the model wrote before its tool call', async () => {
    const turn = setup([
      {
        deltas: [
          '<thread_title>Coffee Brand Launch</thread_title>\nChecking your brand.',
        ],
        toolName: 'get_brands',
      },
      { deltas: ['Start with a tasting event.'] },
    ]);

    await turn.run();

    expect(turn.toolRoundContents).toEqual(['Checking your brand.']);
    expect(turn.completions[0]?.content).toBe('Start with a tasting event.');
    expect(turn.thread.title).toBe('Coffee Brand Launch');
  });

  it('delivers the end of a reply that looks like an unfinished tag', async () => {
    const turn = setup([{ deltas: ['Keep the price ', '<'] }]);

    await turn.run();

    expect(turn.tokens.join('')).toBe('Keep the price <');
    expect(turn.savedMessages[0]?.content).toBe('Keep the price <');
  });
});

describe('later turns', () => {
  it('stream every delta untouched and leave the title alone', async () => {
    const turn = setup([{ deltas: ['Use <', 'thread_title> here.'] }]);

    await turn.run('');

    expect(turn.tokens).toEqual(['Use <', 'thread_title> here.']);
    expect(turn.thread.title).toBe(SEED_TITLE);
  });
});

describe('credits set aside for helpers', () => {
  it('leave less for the run’s own rounds', async () => {
    const isAnswered = async (allocatedCredits: number) => {
      const turn = setup([{ deltas: ['Start with a tasting event.'] }]);
      await turn
        .run('', { allocatedCredits, creditBudget: 20 })
        .catch(() => undefined);
      return turn.completions.length > 0;
    };

    await expect(isAnswered(15)).resolves.toBe(true);
    await expect(isAnswered(16)).resolves.toBe(false);
  });
});

describe('Stop during inference', () => {
  it.each([{ deltas: [] }, { deltas: ['partial'] }])(
    'aborts a silent request even between deltas (%j)',
    async ({ deltas }) => {
      const gate = deferred();
      const turn = setup([{ deltas }], gate.promise);
      const finished = turn.run('');
      await turn.started;
      turn.execution.status = 'CANCELLED';
      try {
        await vi.waitFor(() => expect(turn.signal?.aborted).toBe(true), {
          timeout: 2000,
        });
      } finally {
        // Simulate a provider returning a response despite the abort.
        gate.resolve();
        await finished;
      }
      expect(turn.cancelled).toEqual(['CANCELLED']);
      expect(turn.settledAmounts).toEqual([]);
      expect(turn.completions).toEqual([]);
      expect(turn.savedMessages).toEqual([]);
      expect(turn.failures).toEqual([]);
    },
  );

  it('keeps only the tool round charged when Stop arrives as the final stream ends', async () => {
    const turn = setup([
      { deltas: [], toolName: 'get_brands' },
      { deltas: ['Final answer'] },
    ]);
    turn.beforeSave.mockImplementation(() => {
      turn.execution.status = 'CANCELLED';
    });
    await turn.run('');
    expect(turn.settledAmounts).toEqual([5]);
    expect(turn.cancelled).toEqual(['CANCELLED']);
    expect(turn.savedMessages).toEqual([]);
    expect(turn.completions).toEqual([]);
  });

  it('does not execute a late tool call when Stop wins before the next poll', async () => {
    const gate = deferred();
    const turn = setup([{ deltas: [], toolName: 'get_brands' }], gate.promise);
    const finished = turn.run('');
    await turn.started;
    turn.execution.status = 'CANCELLED';
    gate.resolve();
    await finished;
    expect(turn.settledAmounts).toEqual([]);
    expect(turn.toolRoundContents).toEqual([]);
    expect(turn.savedMessages).toEqual([]);
    expect(turn.cancelled).toEqual(['CANCELLED']);
  });

  it('does not dispatch on redelivery after Stop', async () => {
    const turn = setup([{ deltas: ['old reply'] }]);
    turn.execution.status = 'CANCELLED';
    await turn.run('');
    await turn.run('');
    expect(turn.signal).toBeUndefined();
    expect(turn.tokens).toEqual([]);
    expect(turn.savedMessages).toEqual([]);
  });
});
