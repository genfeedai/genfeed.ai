import { buildToolExecutionContext } from '@api/services/agent-orchestrator/utils/agent-tool-execution-context.util';
import { describe, expect, it } from 'vitest';

type RoundParams = Parameters<typeof buildToolExecutionContext>[0];

const params = {
  context: { organizationId: 'org-1', userId: 'user-1' },
  policy: { brandId: 'brand-1' },
  source: 'chat',
  state: { allocatedCredits: 0, toolCalls: [], totalCreditsUsed: 0 },
  thinkingModel: 'model-1',
  threadId: 'thread-1',
} as unknown as RoundParams;

describe('buildToolExecutionContext', () => {
  it('marks a best-quality ask from the current message', () => {
    expect(
      buildToolExecutionContext(
        params,
        undefined,
        'Make a reel of the launch, best quality please',
      ),
    ).toMatchObject({ isBestQualityRequested: true });
  });

  it('leaves the mark off for any other message', () => {
    expect(
      buildToolExecutionContext(params, undefined, 'Make a reel of the launch'),
    ).not.toHaveProperty('isBestQualityRequested');
    expect(
      buildToolExecutionContext(params, undefined, null),
    ).not.toHaveProperty('isBestQualityRequested');
  });

  it('says whether another agent started the run', () => {
    expect(
      buildToolExecutionContext(
        {
          ...params,
          context: { ...params.context, isSubAgent: true },
        },
        undefined,
        null,
      ).isSubAgent,
    ).toBe(true);
    expect(
      buildToolExecutionContext(params, undefined, null),
    ).not.toHaveProperty('isSubAgent');
  });

  it('tells a tool what is left after charges and helpers’ budgets', () => {
    expect(
      buildToolExecutionContext(
        {
          ...params,
          context: { ...params.context, creditBudget: 100 },
          state: {
            ...params.state,
            allocatedCredits: 40,
            totalCreditsUsed: 15,
          },
        },
        undefined,
        null,
      ).creditBudget,
    ).toBe(45);
  });

  it('counts every ask for a sub-agent, whatever its outcome', () => {
    const toolCalls = [
      { status: 'completed', toolName: 'spawn_content_agent' },
      { status: 'completed', toolName: 'request_asset' },
      { status: 'failed', toolName: 'spawn_content_agent' },
      { status: 'completed', toolName: 'create_post' },
    ];

    expect(
      buildToolExecutionContext(
        {
          ...params,
          state: { ...params.state, toolCalls },
        } as unknown as RoundParams,
        undefined,
        null,
      ).subAgentAskCount,
    ).toBe(3);
  });
});
