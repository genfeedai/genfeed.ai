import { readPersistedAgentScope } from '@api/collections/workflows/utils/workflow-persisted-run-options.util';
import { describe, expect, it } from 'vitest';

const SAVED = {
  brandId: 'brand-1',
  contextVersion: 3,
  organizationId: 'org-1',
  source: 'explicit',
  threadId: 'thread-1',
};
const read = (agentScope: unknown) =>
  readPersistedAgentScope({ agentScope }, 'user-1', 'org-1');

describe('readPersistedAgentScope', () => {
  it.each([
    ['saved now', SAVED],
    [
      'saved by the previous release',
      {
        ...SAVED,
        isLegacyFallback: false,
      },
    ],
  ])('restores a scope %s', (_name, agentScope) => {
    expect(read(agentScope)).toEqual({
      ...SAVED,
      isVersionExplicit: true,
      provenanceId: undefined,
      userId: 'user-1',
    });
  });

  it.each([
    ['another organization', { ...SAVED, organizationId: 'org-2' }],
    ['no thread', { ...SAVED, threadId: undefined }],
    ['no version', { ...SAVED, contextVersion: undefined }],
    ['a guessed brand', { ...SAVED, source: 'legacy_message_history' }],
  ])('refuses a scope with %s', (_name, agentScope) => {
    expect(() => read(agentScope)).toThrow('invalid durable agent scope');
  });
});
