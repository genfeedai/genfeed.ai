import type { HarnessProfilesService } from '@api/collections/harness-profiles/services/harness-profiles.service';
import { resolveTurboRunLearningSignals } from '@api/services/turbo-run/turbo-run-learning-signals';
import { describe, expect, it, vi } from 'vitest';

function serviceWith(profile: unknown): HarnessProfilesService {
  return {
    getActiveForBrand: vi.fn().mockResolvedValue(profile),
  } as unknown as HarnessProfilesService;
}

describe('resolveTurboRunLearningSignals', () => {
  it('counts the approvals generation reads and leaves out rejections without a picked reason', async () => {
    const result = await resolveTurboRunLearningSignals(
      serviceWith({
        avoidFeedback: [{ content: 'a' }, { content: 'b' }],
        examples: { good: ['c'] },
        goodFeedback: [{ content: 'c' }],
      }),
      'org-1',
      'brand-1',
    );

    expect(result).toEqual({ approvalCount: 1, refusalCount: 0 });
  });

  it('counts the refusals that shape the next drafts', async () => {
    const addedAt = new Date().toISOString();
    await expect(
      resolveTurboRunLearningSignals(
        serviceWith({
          avoidFeedback: [
            { addedAt, content: 'a', rejectionReason: 'off_voice' },
            { addedAt, content: 'b', rejectionReason: 'off_voice' },
            { addedAt, content: 'c', rejectionReason: 'wrong_facts' },
          ],
        }),
        'org-1',
        'brand-1',
      ),
    ).resolves.toEqual({ approvalCount: 0, refusalCount: 2 });
  });

  it('returns nothing when no rejection has a picked reason', async () => {
    await expect(
      resolveTurboRunLearningSignals(
        serviceWith({
          avoidFeedback: [{ content: 'a' }, { content: 'b' }, { content: 'c' }],
          examples: { avoid: [], good: [] },
        }),
        'org-1',
        'brand-1',
      ),
    ).resolves.toBeUndefined();
  });

  it('does not count an approval that is no longer a positive example', async () => {
    await expect(
      resolveTurboRunLearningSignals(
        serviceWith({
          examples: { good: ['kept'] },
          goodFeedback: [
            { content: 'kept' },
            { content: 'removed by operator' },
          ],
        }),
        'org-1',
        'brand-1',
      ),
    ).resolves.toEqual({ approvalCount: 1, refusalCount: 0 });
  });

  it('returns nothing when the profile has no feedback yet', async () => {
    await expect(
      resolveTurboRunLearningSignals(
        serviceWith({ examples: { good: ['curated'] } }),
        'org-1',
        'brand-1',
      ),
    ).resolves.toBeUndefined();
  });

  it('returns nothing without a profile, a brand or a service', async () => {
    await expect(
      resolveTurboRunLearningSignals(serviceWith(null), 'org-1', 'brand-1'),
    ).resolves.toBeUndefined();
    await expect(
      resolveTurboRunLearningSignals(serviceWith({}), 'org-1', null),
    ).resolves.toBeUndefined();
    await expect(
      resolveTurboRunLearningSignals(undefined, 'org-1', 'brand-1'),
    ).resolves.toBeUndefined();
  });
});
