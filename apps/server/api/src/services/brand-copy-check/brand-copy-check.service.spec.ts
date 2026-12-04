import { BrandCopyCheckService } from '@api/services/brand-copy-check/brand-copy-check.service';
import type { BrandPublishPolicyService } from '@api/services/brand-publish-policy/brand-publish-policy.service';
import type { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import { describe, expect, it } from 'vitest';

function build(brief: unknown) {
  const recorded: Array<{ postId: string; violations: unknown }> = [];
  const service = new BrandCopyCheckService(
    { resolveBrief: async () => brief } as unknown as HarnessGenerationService,
    {
      recordViolations: async (
        _organizationId: string,
        postId: string,
        violations: unknown,
      ) => {
        recorded.push({ postId, violations });
      },
    } as unknown as BrandPublishPolicyService,
  );
  return { recorded, service };
}

const request = {
  brandId: 'brand-1',
  contentType: 'post' as const,
  organizationId: 'org-1',
  text: 'A real game changer.',
  userId: 'user-1',
};

describe('BrandCopyCheckService', () => {
  it('checks against the brand brief and returns the ids and versions it used', async () => {
    const { service } = build({
      appliedPacks: ['core-content', 'platform-x'],
      guardrails: ['Never write: game changer'],
      receipts: {
        brandOs: 'approved',
        brandOsRevisionId: 'rev-7',
        harnessProfileId: 'profile-3',
        harnessProfileRevision: 12,
      },
    });

    const result = await service.check(request);

    expect(result).toMatchObject({
      receipt: {
        appliedPacks: ['core-content', 'platform-x'],
        brandOs: 'approved',
        brandOsRevisionId: 'rev-7',
        harnessProfileId: 'profile-3',
        harnessProfileRevision: 12,
      },
      status: 'needs_review',
      violations: [{ rule: 'banned_phrase' }],
    });
  });

  it('still runs the channel rules when the brand has no brief', async () => {
    const { service } = build(null);

    const result = await service.check({ ...request, platform: 'twitter' });

    expect(result.receipt).toEqual({ appliedPacks: [], brandOs: 'none' });
    expect(result.checkedRules).toContain('channel_length');
    expect(result.status).toBe('passed');
  });

  it('records only the rule and detail on the draft, and clears them once the copy passes', async () => {
    const { recorded, service } = build({
      appliedPacks: [],
      guardrails: ['Never write: game changer'],
    });

    await service.recordOnPost('org-1', 'post-1', await service.check(request));
    await service.recordOnPost(
      'org-1',
      'post-1',
      await service.check({ ...request, text: 'Monday, again.' }),
    );

    expect(recorded).toEqual([
      {
        postId: 'post-1',
        violations: [
          {
            detail: 'Contains "game changer", which the brand\'s rules ban.',
            rule: 'banned_phrase',
          },
        ],
      },
      { postId: 'post-1', violations: [] },
    ]);
  });
});
