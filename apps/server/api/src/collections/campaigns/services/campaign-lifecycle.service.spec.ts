import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { OUTSIDE_CALLERS } from '@api/action-origin/youtube-app-only.testing';
import { CampaignLifecycleService } from '@api/collections/campaigns/services/campaign-lifecycle.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { PostLifecycleService } from '@api/index';
import {
  ContentCampaignItemOutcomeStatus,
  ContentCampaignLifecycleAction,
  ContentCampaignStatus,
  ReviewDecision,
  TargetExecutionState,
  YOUTUBE_APP_ONLY_MESSAGE,
} from '@genfeedai/contracts';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ORG_ID = 'org-1';
const BRAND_ID = 'cbrand0000001';
const CAMPAIGN_ID = 'ccampaign0001';
const USER_ID = 'legacy-base62-user-id';

function campaignRow(overrides: Record<string, unknown> = {}) {
  return {
    brandId: BRAND_ID,
    brief: 'One brief',
    createdAt: new Date('2026-09-01T00:00:00.000Z'),
    endDate: null,
    id: CAMPAIGN_ID,
    idempotencyKey: null,
    isDeleted: false,
    name: 'Q4 launch',
    objective: null,
    organizationId: ORG_ID,
    startDate: null,
    status: ContentCampaignStatus.DRAFT,
    updatedAt: new Date('2026-09-01T00:00:00.000Z'),
    userId: USER_ID,
    ...overrides,
  };
}

function postRow(overrides: Record<string, unknown> = {}) {
  return {
    brandId: BRAND_ID,
    campaignId: CAMPAIGN_ID,
    id: 'cpost00000001',
    organizationId: ORG_ID,
    parentId: null,
    reviewDecision: ReviewDecision.APPROVED,
    scheduledDate: new Date('2027-09-10T12:00:00.000Z'),
    targetExecutionState: TargetExecutionState.DRAFT,
    userId: USER_ID,
    ...overrides,
  };
}

function asMock(fn: unknown) {
  return fn as ReturnType<typeof vi.fn>;
}

describe('CampaignLifecycleService', () => {
  const prisma = asPrismaService({
    campaign: { findFirst: vi.fn(), update: vi.fn() },
    member: { findFirst: vi.fn() },
    organization: { findFirst: vi.fn() },
    post: { findFirst: vi.fn(), findMany: vi.fn() },
  });
  const postLifecycleService = {
    transition: vi.fn(),
  };
  const publishApprovalsService = {
    createForCurrentPost: vi.fn(),
  };
  const scheduledPostWorkflowQueue = { enqueue: vi.fn() };
  const logger = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };
  let service: CampaignLifecycleService;
  let steps: object[];

  beforeEach(() => {
    vi.resetAllMocks();
    steps = [];
    service = new CampaignLifecycleService(
      prisma,
      logger as never,
      postLifecycleService as unknown as PostLifecycleService,
      publishApprovalsService as never,
      scheduledPostWorkflowQueue as never,
      {
        refreshForPosts: async (organizationId: string, where: object) => {
          steps.push({ asked: { organizationId, ...where } });
        },
      } as never,
    );
    asMock(prisma.campaign.findFirst).mockResolvedValue(campaignRow());
    asMock(prisma.campaign.update).mockResolvedValue(
      campaignRow({ status: ContentCampaignStatus.ACTIVE }),
    );
    asMock(publishApprovalsService.createForCurrentPost).mockResolvedValue({
      artifactVersionPinId: 'pin-1',
      id: 'approval-1',
      operationId: 'op-1',
    });
  });

  it('starts approved scheduled drafts and reports ineligible review independently', async () => {
    asMock(prisma.post.findMany).mockResolvedValue([
      postRow(),
      postRow({
        id: 'cpost00000002',
        reviewDecision: ReviewDecision.REJECTED,
      }),
      postRow({
        id: 'cpost00000003',
        targetExecutionState: TargetExecutionState.PUBLISHED,
      }),
    ]);
    asMock(postLifecycleService.transition).mockResolvedValue({
      kind: 'transitioned',
      target: postRow({
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
    });

    const result = await service.start(ORG_ID, USER_ID, CAMPAIGN_ID);

    expect(result.action).toBe(ContentCampaignLifecycleAction.START);
    expect(result.campaign.status).toBe(ContentCampaignStatus.ACTIVE);
    expect(result.items).toEqual([
      expect.objectContaining({
        id: 'cpost00000001',
        status: ContentCampaignItemOutcomeStatus.SUCCEEDED,
      }),
      expect.objectContaining({
        id: 'cpost00000002',
        retryable: true,
        status: ContentCampaignItemOutcomeStatus.INELIGIBLE,
      }),
      expect.objectContaining({
        id: 'cpost00000003',
        status: ContentCampaignItemOutcomeStatus.SKIPPED,
      }),
    ]);
    expect(postLifecycleService.transition).toHaveBeenCalledTimes(1);
    expect(publishApprovalsService.createForCurrentPost).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'scheduled',
        postId: 'cpost00000001',
      }),
    );
  });

  it('asks what TikTok allows before it schedules the posts of a campaign', async () => {
    asMock(prisma.post.findMany).mockResolvedValue([postRow()]);
    asMock(postLifecycleService.transition).mockImplementation(async () => {
      steps.push({ booked: 'cpost00000001' });
      return {
        kind: 'transitioned',
        target: postRow({
          targetExecutionState: TargetExecutionState.SCHEDULED,
        }),
      };
    });

    await service.start(ORG_ID, USER_ID, CAMPAIGN_ID);

    expect(steps).toEqual([
      { asked: { campaignId: CAMPAIGN_ID, organizationId: ORG_ID } },
      { booked: 'cpost00000001' },
    ]);
  });

  it('leaves a post paused when the person starting the campaign may not approve it', async () => {
    const waiting = postRow({
      reviewDecision: null,
      reviewItemId: 'review-1',
      targetExecutionState: TargetExecutionState.PAUSED,
    });
    asMock(prisma.post.findMany).mockResolvedValue([waiting]);
    asMock(prisma.post.findFirst).mockResolvedValue(waiting);
    asMock(prisma.member.findFirst).mockResolvedValue(null);
    asMock(prisma.organization.findFirst).mockResolvedValue(null);

    const result = await service.start(ORG_ID, USER_ID, CAMPAIGN_ID);

    expect(result.items).toEqual([
      expect.objectContaining({
        executionState: TargetExecutionState.PAUSED,
        reason: expect.stringContaining('Your role cannot approve posts'),
        status: ContentCampaignItemOutcomeStatus.FAILED,
      }),
    ]);
    expect(postLifecycleService.transition).not.toHaveBeenCalled();
  });

  it('repairs an approval failure when Start is retried on the paused post', async () => {
    const scheduled = postRow({
      targetExecutionState: TargetExecutionState.SCHEDULED,
    });
    const paused = postRow({
      targetExecutionState: TargetExecutionState.PAUSED,
    });
    asMock(prisma.post.findMany)
      .mockResolvedValueOnce([postRow()])
      .mockResolvedValueOnce([paused]);
    asMock(prisma.post.findFirst).mockResolvedValue(paused);
    postLifecycleService.transition.mockImplementation(
      async ({ nextState }: { nextState: TargetExecutionState }) => ({
        kind: 'transitioned',
        target: nextState === TargetExecutionState.PAUSED ? paused : scheduled,
      }),
    );
    publishApprovalsService.createForCurrentPost.mockRejectedValueOnce(
      new Error('version pin unavailable'),
    );

    const failed = await service.start(ORG_ID, USER_ID, CAMPAIGN_ID);
    expect(failed.items[0]).toEqual(
      expect.objectContaining({
        executionState: TargetExecutionState.PAUSED,
        retryable: true,
        status: ContentCampaignItemOutcomeStatus.FAILED,
      }),
    );
    const retried = await service.start(ORG_ID, USER_ID, CAMPAIGN_ID);

    expect(retried.items[0]?.status).toBe(
      ContentCampaignItemOutcomeStatus.SUCCEEDED,
    );
    expect(publishApprovalsService.createForCurrentPost).toHaveBeenCalledTimes(
      2,
    );
  });

  it('preserves an already approved scheduled target when Start is retried', async () => {
    asMock(prisma.post.findMany).mockResolvedValue([
      postRow({
        publishApprovalId: 'approval-1',
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
    ]);

    const result = await service.start(ORG_ID, USER_ID, CAMPAIGN_ID);

    expect(result.items[0]?.status).toBe(
      ContentCampaignItemOutcomeStatus.SUCCEEDED,
    );
    expect(publishApprovalsService.createForCurrentPost).not.toHaveBeenCalled();
    expect(postLifecycleService.transition).not.toHaveBeenCalled();
  });

  it('pauses scheduled targets and leaves queued and published work unchanged', async () => {
    asMock(prisma.campaign.findFirst).mockResolvedValue(
      campaignRow({ status: ContentCampaignStatus.ACTIVE }),
    );
    asMock(prisma.campaign.update).mockResolvedValue(
      campaignRow({ status: ContentCampaignStatus.PAUSED }),
    );
    asMock(prisma.post.findMany).mockResolvedValue([
      postRow({ targetExecutionState: TargetExecutionState.SCHEDULED }),
      postRow({
        id: 'cpost00000002',
        targetExecutionState: TargetExecutionState.PUBLISHING,
      }),
      postRow({
        id: 'cpost00000003',
        targetExecutionState: TargetExecutionState.PUBLISHED,
      }),
    ]);
    asMock(postLifecycleService.transition).mockResolvedValue({
      kind: 'transitioned',
      target: postRow({ targetExecutionState: TargetExecutionState.PAUSED }),
    });

    const result = await service.pause(ORG_ID, USER_ID, CAMPAIGN_ID);

    expect(result.campaign.status).toBe(ContentCampaignStatus.PAUSED);
    expect(result.items.map((item) => item.status)).toEqual([
      ContentCampaignItemOutcomeStatus.SUCCEEDED,
      ContentCampaignItemOutcomeStatus.SKIPPED,
      ContentCampaignItemOutcomeStatus.SKIPPED,
    ]);
    expect(postLifecycleService.transition).toHaveBeenCalledWith(
      expect.objectContaining({
        nextState: TargetExecutionState.PAUSED,
        postId: 'cpost00000001',
      }),
    );
  });

  it('keeps a failed item retryable without rolling back siblings', async () => {
    asMock(prisma.post.findMany).mockResolvedValue([
      postRow(),
      postRow({ id: 'cpost00000002' }),
    ]);
    asMock(postLifecycleService.transition)
      .mockResolvedValueOnce({
        kind: 'transitioned',
        target: postRow({
          targetExecutionState: TargetExecutionState.SCHEDULED,
        }),
      })
      .mockRejectedValueOnce(new Error('approval mint failed'));

    const result = await service.start(ORG_ID, USER_ID, CAMPAIGN_ID);

    expect(result.items[0]?.status).toBe(
      ContentCampaignItemOutcomeStatus.SUCCEEDED,
    );
    expect(result.items[1]).toEqual(
      expect.objectContaining({
        retryable: true,
        status: ContentCampaignItemOutcomeStatus.FAILED,
      }),
    );
    expect(prisma.campaign.update).toHaveBeenCalled();
  });

  it('rejects start on an archived campaign', async () => {
    asMock(prisma.campaign.findFirst).mockResolvedValue(
      campaignRow({ status: ContentCampaignStatus.ARCHIVED }),
    );

    await expect(
      service.start(ORG_ID, USER_ID, CAMPAIGN_ID),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.post.findMany).not.toHaveBeenCalled();
  });

  it('never reads a campaign owned by another organization', async () => {
    asMock(prisma.campaign.findFirst).mockResolvedValue(null);

    await expect(
      service.pause('org-2', USER_ID, CAMPAIGN_ID),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each(OUTSIDE_CALLERS)(
    'starts every post for %s but the YouTube one',
    async (_name, caller) => {
      asMock(prisma.post.findMany).mockResolvedValue([
        postRow({ platform: 'twitter' }),
        postRow({ id: 'video', platform: 'youtube' }),
      ]);
      asMock(postLifecycleService.transition).mockResolvedValue({
        kind: 'transitioned',
        target: postRow({
          targetExecutionState: TargetExecutionState.SCHEDULED,
        }),
      });

      const result = await runWithActionOrigin(caller, () =>
        service.start(ORG_ID, USER_ID, CAMPAIGN_ID),
      );

      expect(result.items[0]).toMatchObject({
        id: 'cpost00000001',
        status: ContentCampaignItemOutcomeStatus.SUCCEEDED,
      });
      expect(result.items[1]?.status).not.toBe(
        ContentCampaignItemOutcomeStatus.SUCCEEDED,
      );
      expect(JSON.stringify(result.items[1])).toContain(
        YOUTUBE_APP_ONLY_MESSAGE,
      );
      expect(asMock(postLifecycleService.transition).mock.calls).toHaveLength(
        1,
      );
    },
  );
});
