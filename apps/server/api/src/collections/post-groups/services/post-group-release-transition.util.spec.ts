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
            rule: 'guardrail',
          },
        ],
      }),
    );

    expect(reason).toContain('Approval of the release failed');
    expect(reason).toContain('policy_violation');
    expect(reason).toContain('brand_policy_held');
    expect(reason).toContain('guardrail');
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
    expect(reason).toContain('branded_receipt_held');
    expect(reason).toContain(
      'An owner, admin or creator must approve it in the app',
    );
  });

  it('tells a check that could not run from a rule the post broke', () => {
    const reason = approvalFailureReason(
      new BrandedPublishHoldException({
        brandId: 'brand-1',
        reason: 'policy_violation',
        violations: [{ detail: 'Timed out', rule: 'policy_judge_unavailable' }],
      }),
    );

    expect(reason).toContain('brand_policy_check_unavailable');
    expect(reason).not.toContain('brand_policy_held');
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
