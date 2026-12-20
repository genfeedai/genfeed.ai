import { buildToolExecutionContext } from '@api/services/agent-orchestrator/utils/agent-tool-execution-context.util';
import { describe, expect, it } from 'vitest';

type RoundParams = Parameters<typeof buildToolExecutionContext>[0];

const params = {
  context: { organizationId: 'org-1', userId: 'user-1' },
  policy: { brandId: 'brand-1' },
  source: 'chat',
  state: { totalCreditsUsed: 0 },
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
});
