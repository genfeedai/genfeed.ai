import { describe, expect, it } from 'vitest';
import { getActionDefinition } from '../../action-registry';

describe('helper agent tools', () => {
  it.each(['spawn_content_agent', 'request_asset'])(
    'lets %s ask for part of the run’s budget without requiring it',
    (name) => {
      const schema = getActionDefinition(name)?.inputSchema;

      expect(schema).toMatchObject({
        properties: { creditBudget: { type: 'number' } },
        required: expect.not.arrayContaining(['creditBudget']),
      });
    },
  );
});
