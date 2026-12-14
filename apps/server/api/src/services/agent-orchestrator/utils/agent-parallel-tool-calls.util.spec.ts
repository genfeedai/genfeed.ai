import { agentToolCreditFloor } from '@api/services/agent-orchestrator/constants/agent-credit-costs.constant';
import { getGenerationPreparationRedirect } from '@api/services/agent-orchestrator/utils/agent-generation-prepare-redirect.util';
import {
  groupToolCalls,
  isParallelSafeToolCall,
  settleToolBatch,
} from '@api/services/agent-orchestrator/utils/agent-parallel-tool-calls.util';
import { resolveTerminalToolOutcome } from '@api/services/agent-orchestrator/utils/agent-terminal-tool-result.util';
import type { OpenRouterToolCallResponse } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { ALL_TOOLS, type CuratedActionName } from '@genfeedai/actions';
import { describe, expect, it, vi } from 'vitest';

const everyTool = new Set(
  ALL_TOOLS.map((tool) => tool.name as CuratedActionName),
);

function call(name: string): OpenRouterToolCallResponse {
  return {
    function: { arguments: '{}', name },
    id: `call-${name}`,
    type: 'function',
  };
}

describe('isParallelSafeToolCall', () => {
  const parallelTools = ALL_TOOLS.filter((tool) =>
    isParallelSafeToolCall(call(tool.name), everyTool),
  );

  it('covers the everyday reads', () => {
    expect(parallelTools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['get_analytics', 'get_brands', 'get_posts']),
    );
  });

  it.each(parallelTools.map((tool) => [tool.name, tool] as const))(
    '%s is free, unconfirmed, non-terminal and never redirected',
    (name, tool) => {
      expect(agentToolCreditFloor(name, {})).toBe(0);
      expect(tool.mutationPolicy).toBeUndefined();
      expect(tool.annotations?.destructiveHint ?? false).toBe(false);
      expect(
        resolveTerminalToolOutcome(
          name as CuratedActionName,
          {},
          { creditsUsed: 0, data: {}, success: true },
        ),
      ).toBeUndefined();
      expect(
        getGenerationPreparationRedirect(name, new Set(everyTool)),
      ).toBeNull();
    },
  );

  it.each([
    'create_post',
    'discover_engagements',
    'find_tools',
    'generate',
    'render_dashboard',
    'score_seo',
    'suggest_ingredient_alternatives',
    'not_a_tool',
  ])('keeps %s in strict order', (name) => {
    expect(isParallelSafeToolCall(call(name), everyTool)).toBe(false);
  });

  it('keeps a read the turn may not use in strict order', () => {
    expect(isParallelSafeToolCall(call('get_posts'), new Set())).toBe(false);
  });
});

describe('groupToolCalls', () => {
  it('joins only neighbouring reads and never moves a call', () => {
    const names = [
      'get_posts',
      'get_brands',
      'create_post',
      'create_post',
      'get_analytics',
    ];
    expect(
      groupToolCalls(names.map(call), everyTool).map((group) =>
        group.map((toolCall) => toolCall.function.name),
      ),
    ).toEqual([
      ['get_posts', 'get_brands'],
      ['create_post'],
      ['create_post'],
      ['get_analytics'],
    ]);
  });
});

describe('settleToolBatch', () => {
  it('starts no waiting run after a failure and reports every outcome', async () => {
    const error = new Error('boom');
    const started: number[] = [];
    let finishReads: () => void = () => undefined;
    const readsFinished = new Promise<void>((resolve) => {
      finishReads = resolve;
    });
    const batch = settleToolBatch(
      Array.from({ length: 7 }, (_, index) => async () => {
        started.push(index);
        if (index === 0) throw error;
        await readsFinished;
        return index;
      }),
    );
    await vi.waitFor(() => expect(started).toHaveLength(5));
    finishReads();
    const outcomes = await batch;

    expect(started).toEqual([0, 1, 2, 3, 4]);
    expect(outcomes[0]).toEqual({ error, kind: 'failed' });
    expect(outcomes[4]).toMatchObject({ kind: 'settled', value: 4 });
    expect(outcomes.slice(5)).toEqual([
      { kind: 'cancelled' },
      { kind: 'cancelled' },
    ]);
  });
});
