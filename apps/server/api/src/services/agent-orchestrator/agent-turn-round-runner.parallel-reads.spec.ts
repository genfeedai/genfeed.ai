import { AgentTurnRoundRunnerService } from '@api/services/agent-orchestrator/agent-turn-round-runner.service';
import type {
  AgentToolRoundState,
  AgentToolRoundStrategy,
} from '@api/services/agent-orchestrator/interfaces/agent-turn-round-runner.interface';
import { AgentToolConfirmationService } from '@api/services/agent-orchestrator/tools/agent-tool-confirmation.service';
import type { OpenRouterMessage } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import type { CuratedActionName } from '@genfeedai/actions';
import { RouterPriority } from '@genfeedai/contracts';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type PendingTool = {
  fail: (error: Error) => void;
  finish: (result?: Partial<AgentToolResult>) => void;
};

describe('AgentTurnRoundRunnerService parallel reads', () => {
  const loggerService = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };
  /** Every boundary of the round, in the order it happened. */
  let timeline: string[];
  let pending: Map<string, PendingTool>;
  let runner: AgentTurnRoundRunnerService;

  beforeEach(() => {
    vi.clearAllMocks();
    timeline = [];
    pending = new Map();
    const executeTool = (toolName: string) =>
      new Promise<AgentToolResult>((resolve, reject) => {
        timeline.push(`run ${toolName}`);
        pending.set(toolName, {
          fail: (error) => {
            timeline.push(`failed ${toolName}`);
            reject(error);
          },
          finish: (result) => {
            timeline.push(`settled ${toolName}`);
            resolve({
              creditsUsed: 0,
              data: { from: toolName },
              success: true,
              ...result,
            });
          },
        });
      });
    runner = new AgentTurnRoundRunnerService(
      loggerService as never,
      {
        checkOrganizationCreditsAvailable: vi.fn().mockResolvedValue(true),
        deductCreditsFromOrganization: vi.fn(),
        reserveCredits: vi.fn().mockResolvedValue({ amount: 1, id: 'hold-1' }),
        settleReservation: vi.fn(),
      } as never,
      { executeTool } as never,
      new AgentToolConfirmationService(
        loggerService as never,
        { get: vi.fn().mockResolvedValue(null) } as never,
      ),
      {
        evaluateToolResult: vi.fn(async ({ content }: { content: string }) => ({
          content,
          outcome: 'allowed' as const,
        })),
      } as never,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function startRound(
    toolNames: CuratedActionName[],
    strategy: AgentToolRoundStrategy = {},
  ) {
    const state: AgentToolRoundState = {
      allocatedCredits: 0,
      artifactMetadata: [],
      highestRiskLevel: 'low',
      latestUiBlocks: null,
      reviewRequired: false,
      toolCalls: [],
      totalCreditsUsed: 0,
      uiActions: [],
    };
    const messages: OpenRouterMessage[] = [
      { content: 'What should I post next?', role: 'user' },
    ];
    const round = runner.executeToolRound({
      allowedToolNames: new Set(toolNames),
      assistantContent: null,
      context: {
        executionId: 'run-1',
        organizationId: 'org-1',
        userId: 'user-1',
      },
      generationPriority: RouterPriority.BALANCED,
      messages,
      model: 'test-model',
      policy: { organizationId: 'org-1' } as never,
      state,
      strategy: {
        onToolCompleted: async ({ toolName }) => {
          timeline.push(`completed ${toolName}`);
        },
        onToolStarted: async ({ toolName }) => {
          timeline.push(`started ${toolName}`);
        },
        ...strategy,
      },
      threadId: 'thread-1',
      toolCalls: toolNames.map((name) => ({
        function: { arguments: '{}', name },
        id: `call-${name}`,
        type: 'function' as const,
      })),
    });
    // A rejection is asserted later; keep it from surfacing as unhandled first.
    round.catch(() => undefined);
    return { messages, round, state };
  }

  /** Lets every microtask the runner has queued run. */
  async function flush(): Promise<void> {
    await new Promise((resolve) => setImmediate(resolve));
  }

  function toolMessageIds(messages: OpenRouterMessage[]): unknown[] {
    return messages
      .filter((message) => message.role === 'tool')
      .map((message) => message.tool_call_id);
  }

  it('overlaps two reads and keeps the model order of their results', async () => {
    const { messages, round, state } = startRound([
      'get_analytics',
      'get_posts',
    ]);
    await flush();
    expect([...pending.keys()]).toEqual(['get_analytics', 'get_posts']);

    // The second read answers first.
    pending.get('get_posts')?.finish();
    await flush();
    pending.get('get_analytics')?.finish();

    await expect(round).resolves.toEqual({ isCancelled: false });
    expect(toolMessageIds(messages)).toEqual([
      'call-get_analytics',
      'call-get_posts',
    ]);
    expect(
      messages
        .filter((message) => message.role === 'tool')
        .map((message) => JSON.parse(String(message.content)).data.from),
    ).toEqual(['get_analytics', 'get_posts']);
    expect(state.toolCalls.map((call) => call.toolName)).toEqual([
      'get_analytics',
      'get_posts',
    ]);
    expect(timeline).toEqual([
      'started get_analytics',
      'started get_posts',
      'run get_analytics',
      'run get_posts',
      'settled get_posts',
      'settled get_analytics',
      'completed get_analytics',
      'completed get_posts',
    ]);
  });

  it('times each read by its own finish, not by the slowest one', async () => {
    vi.useFakeTimers();
    const { round, state } = startRound(['get_analytics', 'get_posts']);
    await vi.advanceTimersByTimeAsync(100);
    pending.get('get_posts')?.finish();
    await vi.advanceTimersByTimeAsync(900);
    pending.get('get_analytics')?.finish();
    await round;

    expect(state.toolCalls.map((call) => call.durationMs)).toEqual([1000, 100]);
  });

  it('bounds how many reads run at once', async () => {
    const reads: CuratedActionName[] = [
      'get_account',
      'get_analytics',
      'get_assets',
      'get_brands',
      'get_posts',
      'get_trends',
      'get_workflows',
    ];
    const { messages, round } = startRound(reads);
    await flush();
    expect([...pending.keys()]).toEqual(reads.slice(0, 5));

    for (const read of reads) {
      pending.get(read)?.finish();
      await flush();
    }
    await round;
    expect(toolMessageIds(messages)).toEqual(
      reads.map((read) => `call-${read}`),
    );
  });

  it('runs a mutating tool alone, between the reads around it', async () => {
    const { messages, round } = startRound([
      'get_analytics',
      'get_posts',
      'start_outreach_sequence',
      'get_trends',
      'get_assets',
    ]);
    await flush();
    expect([...pending.keys()]).toEqual(['get_analytics', 'get_posts']);

    pending.get('get_analytics')?.finish();
    await flush();
    expect(pending.has('start_outreach_sequence')).toBe(false);

    pending.get('get_posts')?.finish();
    await flush();
    expect(timeline.slice(-4)).toEqual([
      'completed get_analytics',
      'completed get_posts',
      'started start_outreach_sequence',
      'run start_outreach_sequence',
    ]);

    pending.get('start_outreach_sequence')?.finish();
    await flush();
    expect(timeline.slice(-5)).toEqual([
      'completed start_outreach_sequence',
      'started get_trends',
      'started get_assets',
      'run get_trends',
      'run get_assets',
    ]);

    pending.get('get_assets')?.finish();
    pending.get('get_trends')?.finish();
    await round;
    expect(toolMessageIds(messages)).toEqual([
      'call-get_analytics',
      'call-get_posts',
      'call-start_outreach_sequence',
      'call-get_trends',
      'call-get_assets',
    ]);
  });

  it.each<CuratedActionName>([
    'discover_engagements', // charges a credit
    'fetch_x_posts', // paid provider read
    'score_seo', // named like a read, but stores the score it computed
    'suggest_ingredient_alternatives', // ends the turn
  ])('never overlaps %s with a read', async (toolName) => {
    const { round } = startRound([toolName, 'get_posts']);
    await flush();
    expect([...pending.keys()]).toEqual([toolName]);

    pending.get(toolName)?.finish();
    await flush();
    pending.get('get_posts')?.finish();
    await round;
  });

  it('starts no further read and no later tool once the run is cancelled', async () => {
    vi.useFakeTimers();
    let isStopped = false;
    const reads: CuratedActionName[] = [
      'get_account',
      'get_analytics',
      'get_assets',
      'get_brands',
      'get_posts',
      'get_trends',
    ];
    const { messages, round, state } = startRound(
      [...reads, 'start_outreach_sequence'],
      {
        onAfterTool: async () => (isStopped ? 'cancel' : 'continue'),
        onBeforeTool: async () => (isStopped ? 'cancel' : 'continue'),
      },
    );
    await vi.advanceTimersByTimeAsync(100);
    expect(pending.size).toBe(5);

    isStopped = true;
    pending.get('get_analytics')?.finish();
    await vi.advanceTimersByTimeAsync(1500);

    await expect(round).resolves.toEqual({
      isCancelled: true,
      wasInterrupted: true,
    });
    expect(pending.has('get_trends')).toBe(false);
    expect(pending.has('start_outreach_sequence')).toBe(false);
    // The read that did finish stays on the audit trail; the model sees nothing.
    expect(state.toolCalls.map((call) => call.toolName)).toEqual([
      'get_analytics',
    ]);
    expect(toolMessageIds(messages)).toEqual([]);
  });

  it('runs nothing when the run is already cancelled', async () => {
    const { round } = startRound(['get_analytics', 'get_posts'], {
      onBeforeTool: async () => 'cancel',
    });
    await expect(round).resolves.toEqual({ isCancelled: true });
    expect(timeline).toEqual([]);
  });

  it('records the reads before a failed one, then rethrows its error', async () => {
    const { messages, round, state } = startRound([
      'get_analytics',
      'get_posts',
      'get_trends',
      'start_outreach_sequence',
    ]);
    await flush();
    pending.get('get_posts')?.fail(new Error('scope denied'));
    await flush();
    pending.get('get_trends')?.fail(new Error('scope denied later'));
    pending.get('get_analytics')?.finish();

    await expect(round).rejects.toThrow(/^scope denied$/);
    expect(state.toolCalls.map((call) => call.toolName)).toEqual([
      'get_analytics',
    ]);
    expect(toolMessageIds(messages)).toEqual(['call-get_analytics']);
    expect(pending.has('start_outreach_sequence')).toBe(false);
  });
});
