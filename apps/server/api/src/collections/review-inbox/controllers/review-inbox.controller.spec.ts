import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { ReviewInboxController } from '@api/collections/review-inbox/controllers/review-inbox.controller';
import type { PublishApprovalHistoryService } from '@api/collections/review-inbox/services/publish-approval-history.service';
import type { ReviewInboxService } from '@api/collections/review-inbox/services/review-inbox.service';
import type { ReviewInboxDecisionService } from '@api/collections/review-inbox/services/review-inbox-decision.service';
import type { ScheduledReleaseBatchApprovalService } from '@api/collections/review-inbox/services/scheduled-release-batch-approval.service';
import {
  PublishApprovalMethod,
  PublishApprovalStatus,
} from '@genfeedai/contracts';
import type { IReviewInboxItem } from '@genfeedai/contracts/interfaces';
import type { Request } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const user: AuthenticatedUser = {
  brandId: 'brand-1',
  id: 'auth-user',
  organizationId: 'org-1',
  userId: 'user-1',
};

const access = {
  brandIds: undefined,
  canApprovePosts: false,
  canResolveMcpApprovals: false,
  canResolveWorkflowGates: true,
};

const item: IReviewInboxItem = {
  actionDetails: null,
  actionSummary:
    'Continue Weekly posts with the output waiting at its review gate',
  actionTitle: 'Continue Weekly posts',
  approvalId: null,
  batchCount: null,
  question: null,
  brandId: 'brand-1',
  brandLabel: 'Acme',
  brandLogoUrl: null,
  estimatedCredits: null,
  executionId: 'exec-1',
  expiresAt: null,
  id: 'workflow_review_gate:exec-1:gate-1',
  isResolvable: true,
  kind: 'workflow_review_gate',
  nodeId: 'gate-1',
  preview: { caption: 'Caption', mediaUrl: null },
  reasons: [],
  requestedAt: '2026-10-01T00:00:00.000Z',
  requestedByLabel: null,
  source: 'workflow',
  sourceLabel: 'Weekly posts',
  status: 'pending',
  toolName: null,
  workflowId: 'wf-1',
};

function buildRequest(): Request {
  return {
    get: vi.fn(),
    headers: {},
    originalUrl: '/v1/review-inbox',
    protocol: 'https',
    query: {},
    url: '/v1/review-inbox',
  } as unknown as Request;
}

describe('ReviewInboxController', () => {
  const reviewInbox = {
    listPending: vi.fn(),
    resolveViewerAccess: vi.fn(),
  };
  const decisions = { decide: vi.fn(), decideMany: vi.fn() };
  const scheduledBatches = { getReview: vi.fn(), resumeStalled: vi.fn() };
  const approvalHistory = { listRecent: vi.fn() };
  let controller: ReviewInboxController;

  beforeEach(() => {
    vi.clearAllMocks();
    reviewInbox.resolveViewerAccess.mockResolvedValue(access);
    reviewInbox.listPending.mockResolvedValue([item]);
    controller = new ReviewInboxController(
      reviewInbox as unknown as ReviewInboxService,
      decisions as unknown as ReviewInboxDecisionService,
      scheduledBatches as unknown as ScheduledReleaseBatchApprovalService,
      approvalHistory as unknown as PublishApprovalHistoryService,
    );
  });

  it('lists the selected brand inbox as serialized rows', async () => {
    const response = await controller.list(buildRequest(), user);

    expect(reviewInbox.listPending).toHaveBeenCalledWith(
      { brandId: 'brand-1', organizationId: 'org-1' },
      access,
    );
    expect(response.data).toEqual([
      expect.objectContaining({
        attributes: expect.objectContaining({
          kind: 'workflow_review_gate',
          reasons: [],
          source: 'workflow',
        }),
        id: 'workflow_review_gate:exec-1:gate-1',
        type: 'review-inbox-item',
      }),
    ]);
  });

  it('lists the publish approval history within the viewer access', async () => {
    approvalHistory.listRecent.mockResolvedValue([
      {
        actorLabel: 'Ada Lovelace',
        approvedAt: '2026-12-15T10:00:00.000Z',
        brandId: 'brand-1',
        brandLabel: 'Acme',
        id: 'approval-1',
        method: PublishApprovalMethod.AGENT_REPORTED,
        platforms: ['linkedin'],
        postId: 'post-1',
        postLabel: 'Launch post',
        scheduledAt: null,
        status: PublishApprovalStatus.PUBLISHED,
      },
    ]);

    const response = await controller.listHistory(buildRequest(), user);

    expect(approvalHistory.listRecent).toHaveBeenCalledWith(
      { brandId: 'brand-1', organizationId: 'org-1' },
      access,
    );
    expect(response.data).toEqual([
      expect.objectContaining({
        attributes: expect.objectContaining({
          method: 'agent_reported',
          postLabel: 'Launch post',
          status: 'published',
        }),
        id: 'approval-1',
        type: 'publish-approval-history',
      }),
    ]);
  });

  it('resolves a decision with the viewer access', async () => {
    decisions.decide.mockResolvedValue({
      decision: 'approve',
      id: item.id,
      itemId: item.id,
      kind: 'workflow_review_gate',
      resolvedAt: '2026-10-02T00:00:00.000Z',
      status: 'approved',
    });

    const response = await controller.decide(buildRequest(), user, {
      decision: 'approve',
      itemId: item.id,
    });

    expect(decisions.decide).toHaveBeenCalledWith(user, access, {
      decision: 'approve',
      itemId: item.id,
    });
    expect(response.data).toMatchObject({
      attributes: { status: 'approved' },
      id: item.id,
      type: 'review-inbox-decision',
    });
  });

  it('resolves a batch decision with the viewer access', async () => {
    const result = { decided: [], failed: [{ itemId: 'x', message: 'no' }] };
    decisions.decideMany.mockResolvedValue(result);

    const response = await controller.decideMany(buildRequest(), user, {
      decision: 'reject',
      itemIds: [item.id, 'x'],
    });

    expect(decisions.decideMany).toHaveBeenCalledWith(user, access, {
      decision: 'reject',
      itemIds: [item.id, 'x'],
    });
    expect(response).toBe(result);
  });

  it('does not open a batch for a plain member', async () => {
    await expect(
      controller.getBatch(buildRequest(), user, 'approval-1'),
    ).rejects.toThrow('Only owners, admins and creators');
    expect(scheduledBatches.getReview).not.toHaveBeenCalled();
  });

  it.each([
    ['as it stands', 'pending', false],
    ['again once a stalled run resumes', 'scheduling', true],
  ])(
    'reads a batch %s with media signed for the viewer',
    async (_label, status, resumed) => {
      reviewInbox.resolveViewerAccess.mockResolvedValue({
        ...access,
        canApprovePosts: true,
      });
      scheduledBatches.resumeStalled.mockResolvedValue(resumed);
      scheduledBatches.getReview
        .mockImplementationOnce(async (org: string, viewer: string) => ({
          media: `signed:${org}:${viewer}`,
          status,
        }))
        .mockImplementationOnce(async (org: string, viewer: string) => ({
          media: `signed:${org}:${viewer}`,
          status: 'scheduled',
        }));

      await expect(
        controller.getBatch(buildRequest(), user, 'approval-1'),
      ).resolves.toEqual({
        media: 'signed:org-1:user-1',
        status: resumed ? 'scheduled' : status,
      });
    },
  );
});
