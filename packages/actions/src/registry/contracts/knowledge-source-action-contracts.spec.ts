import { describe, expect, it } from 'vitest';

import { getKnowledgeSourceActionContract } from './knowledge-source-action-contracts';

describe('knowledge.source.finalize output contract', () => {
  const statuses = (): readonly string[] => {
    const schema = getKnowledgeSourceActionContract('knowledge.source.finalize')
      ?.outputSchema as {
      properties?: { status?: { enum?: readonly string[] } };
    };
    return schema.properties?.status?.enum ?? [];
  };

  it.each(['completed', 'failed', 'queued', 'skipped', 'unsupported'])(
    'accepts the %s terminal status the ingest service can return',
    (status) => {
      expect(statuses()).toContain(status);
    },
  );

  it('does not accept the intermediate ready state as a final result', () => {
    expect(statuses()).not.toContain('ready');
  });
});
