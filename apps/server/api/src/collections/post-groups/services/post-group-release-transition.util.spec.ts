import { approvalFailureReason } from '@api/collections/post-groups/services/post-group-release-transition.util';
import { BrandedPublishHoldException } from '@api/services/branded-text-generation/branded-publish-hold.service';
import { describe, expect, it } from 'vitest';

describe('approvalFailureReason', () => {
  it('says which rule held a policy-held release, not only the class name', () => {
    const reason = approvalFailureReason(
      new BrandedPublishHoldException({
        brandId: 'brand-1',
        reason: 'policy_violation',
        violations: [
          {
            detail: 'Do not sound like: generic AI SaaS landing page copy',
            rule: 'do_not_sound_like',
          },
        ],
      }),
    );

    expect(reason).toContain('Approval of the release failed');
    expect(reason).toContain('policy_violation');
    expect(reason).toContain('do_not_sound_like');
    expect(reason).toContain('generic AI SaaS landing page copy');
    expect(reason).not.toBe(
      'Approval of the release failed: Branded Publish Hold Exception',
    );
  });

  it('says a receipt hold needs a member, with its hold reason', () => {
    const reason = approvalFailureReason(
      new BrandedPublishHoldException({
        brandId: 'brand-1',
        reason: 'needs_review',
        receiptId: 'receipt-1',
      }),
    );

    expect(reason).toContain('needs_review');
    expect(reason).toContain('A member must approve it in the app');
  });

  it('keeps the message of any other error', () => {
    expect(approvalFailureReason(new Error('queue offline'))).toBe(
      'Approval of the release failed: queue offline',
    );
  });

  it('handles a thrown value that is not an error', () => {
    expect(approvalFailureReason('nope')).toBe(
      'Approval of the release failed: unknown error',
    );
  });
});
