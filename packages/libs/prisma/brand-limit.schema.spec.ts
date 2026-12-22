import { describe, expect, it } from 'vitest';
import { brandScope } from './brand-limit.schema';

describe('brandScope', () => {
  // A compound link carries the organization too, so `is: null` on it matches
  // nothing: an empty link has to be found by its own key column.
  it.each([
    ['ContextEntry', 'sourceAgentMemory', 'sourceAgentMemoryId'],
    ['ContextEmbeddingJob', 'sourceMemory', 'sourceMemoryId'],
  ])('keeps a %s whose %s is empty', (model, relation, key) => {
    const scope = JSON.stringify(brandScope(model, ['brand-a']));

    expect(scope).toContain(`{"${key}":null},{"${relation}":{"is":`);
    expect(scope).not.toContain(`{"${relation}":{"is":null}}`);
  });
});
