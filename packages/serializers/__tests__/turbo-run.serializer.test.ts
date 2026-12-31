import {
  ReviewDecision,
  TurboRunItemStatus,
  TurboRunStatus,
} from '@genfeedai/contracts';
import type { ITurboRunSummary } from '@genfeedai/contracts/interfaces';
import { TurboRunSerializer } from '@serializers/server/content/turbo-run.serializer';
import { describe, expect, it } from 'vitest';

describe('TurboRunSerializer', () => {
  // Approvals finds a draft's accounts through the brand of its run, so a
  // dropped field leaves every social draft without an account to approve.
  it('sends every field the API builds for a review run', () => {
    // Nothing fills `completedItems` or `totalItems`; the counts replaced them.
    const summary: Omit<
      Required<ITurboRunSummary>,
      'completedItems' | 'id' | 'totalItems'
    > = {
      brandId: 'brand-1',
      completedAt: '2026-12-30T12:30:00.000Z',
      completedCount: 1,
      contentMix: {
        carouselPercent: 10,
        imagePercent: 60,
        reelPercent: 5,
        storyPercent: 0,
        videoPercent: 25,
      },
      createdAt: '2026-12-30T12:23:43.517Z',
      failedCount: 0,
      items: [
        {
          createdAt: '2026-12-30T12:23:43.517Z',
          format: 'post',
          id: 'item-1',
          platform: 'twitter',
          postCredentialId: 'credential-1',
          postId: 'post-1',
          postPlatform: 'twitter',
          postScheduledDate: '2027-01-02T09:00:00.000Z',
          reviewDecision: ReviewDecision.UNSET,
          status: TurboRunItemStatus.COMPLETED,
          turboRunId: 'run-1',
        },
      ],
      learningSignals: { approvalCount: 4, refusalCount: 2 },
      pendingCount: 0,
      platforms: ['twitter'],
      status: TurboRunStatus.COMPLETED,
      totalCount: 1,
    };

    const { data } = TurboRunSerializer.serialize({ ...summary, id: 'run-1' });

    expect(data.id).toBe('run-1');
    expect(data.attributes).toEqual(summary);
  });
});
