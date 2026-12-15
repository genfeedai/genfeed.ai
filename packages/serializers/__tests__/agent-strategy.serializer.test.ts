import { AgentStrategySerializer } from '@serializers/server/automation/agent-strategy.serializer';
import { describe, expect, it } from 'vitest';

describe('AgentStrategySerializer', () => {
  it('leaves out an auto-publish confidence threshold still stored on older strategies', () => {
    const output = AgentStrategySerializer.serialize({
      autoPublishConfidenceThreshold: 0.8,
      id: 'strategy-1',
      label: 'Always-on clips',
    }) as { data: { attributes: Record<string, unknown>; id: string } };

    expect(output.data.id).toBe('strategy-1');
    expect(output.data.attributes).toMatchObject({ label: 'Always-on clips' });
    expect(output.data.attributes).not.toHaveProperty(
      'autoPublishConfidenceThreshold',
    );
  });
});
