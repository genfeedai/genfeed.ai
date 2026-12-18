import { TargetExecutionState } from '@genfeedai/contracts';
import type { IReleaseGroup } from '@genfeedai/contracts/interfaces';
import { withProviderDraftTargets } from '@mcp/services/client/provider-draft.util';
import { describe, expect, it } from 'vitest';

describe('withProviderDraftTargets', () => {
  it('reads a target delivered as a provider draft as a draft and leaves the others alone', () => {
    const release = {
      id: 'release-1',
      targets: [
        {
          executionState: TargetExecutionState.PUBLISHED,
          id: 'draft',
          isProviderDraft: true,
          url: 'https://dev.to/brand/a-title-temp-slug-123',
        },
        { executionState: TargetExecutionState.PUBLISHED, id: 'live' },
        { executionState: TargetExecutionState.FAILED, id: 'failed' },
      ],
    } as unknown as IReleaseGroup;

    expect(
      withProviderDraftTargets(release).targets?.map((target) => [
        target.id,
        target.executionState,
        target.url,
      ]),
    ).toEqual([
      ['draft', 'draft', 'https://dev.to/brand/a-title-temp-slug-123'],
      ['live', 'published', undefined],
      ['failed', 'failed', undefined],
    ]);
  });

  it('passes through an answer that carries no targets', () => {
    const release = { id: 'release-1' } as unknown as IReleaseGroup;
    expect(withProviderDraftTargets(release)).toBe(release);
  });
});
