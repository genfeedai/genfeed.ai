import {
  type CampaignTargetsService,
  INTERRUPTED_MESSAGE,
} from '@api/collections/campaign-targets/services/campaign-targets.service';
import type { OutreachCampaignDocument } from '@api/collections/outreach-campaigns/schemas/outreach-campaign.schema';
import type { OutreachCampaignsService } from '@api/collections/outreach-campaigns/services/outreach-campaigns.service';
import type { SystemWorkflowActionRequest } from '@api/collections/workflows/system-workflow-runner.service';
import {
  type CampaignSkipReason,
  type CampaignTargetStatus,
  CampaignType,
} from '@genfeedai/contracts';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';
import { HttpException } from '@nestjs/common';

const NOT_PREPARED_MESSAGE = 'This could not be prepared for sending.';

type Services = {
  campaigns: OutreachCampaignsService;
  targets: CampaignTargetsService;
};

type TargetRef = {
  campaignId: string;
  organizationId: string;
  targetId: string;
};

/** Marks a target as skipped, and counts it only when that changed it. */
export const skipCampaignTarget = traced(
  'skipCampaignTarget',
  async (
    { campaigns, targets }: Services,
    { campaignId, organizationId, targetId }: TargetRef,
    reason: CampaignSkipReason,
    expectedStatus?: CampaignTargetStatus,
  ): Promise<void> => {
    const skipped = await targets.markAsSkipped(
      targetId,
      organizationId,
      reason,
      expectedStatus,
    );
    if (skipped) {
      await campaigns.incrementSkippedCounter(campaignId, organizationId);
    }
  },
);

/** Marks a claimed target as failed, and counts it only when that changed it. */
export const failCampaignTarget = traced(
  'failCampaignTarget',
  async (
    { campaigns, targets }: Services,
    { campaignId, organizationId, targetId }: TargetRef,
    error: string,
  ): Promise<void> => {
    const target = await targets.findById(targetId, organizationId, campaignId);
    const failed = await targets.markAsFailed(
      targetId,
      organizationId,
      error,
      (target?.retryCount || 0) + 1,
    );
    if (failed) {
      await campaigns.incrementFailedCounter(campaignId, organizationId);
    }
  },
);

/**
 * The targets a campaign can send to now, no more than its account has slots
 * for. First ends those whose post is too old or that a crashed run left behind.
 */
export const findSendableTargets = traced(
  'findSendableTargets',
  async (
    { campaigns, targets }: Services,
    campaign: Pick<
      OutreachCampaignDocument,
      'campaignType' | 'id' | 'organizationId'
    >,
    limit: number,
    options: { scheduleVersion?: number } = {},
  ) => {
    const { campaignType, id, organizationId } = campaign;
    const failed = await targets.failStaleClaims(id, organizationId);
    if (failed > 0) {
      await campaigns.incrementFailedCounter(id, organizationId, failed);
    }
    // A person to message has no post that can be too old.
    const skipped =
      campaignType === CampaignType.DM_OUTREACH
        ? 0
        : await targets.skipOldPosts(id, organizationId);
    if (skipped > 0) {
      await campaigns.incrementSkippedCounter(id, organizationId, skipped);
    }
    const free = await campaigns.countFreeSlots(id, organizationId);
    return free > 0
      ? targets.getPendingTargets(
          id,
          organizationId,
          Math.min(limit, free),
          options,
        )
      : [];
  },
);

type StepState = { outcome?: { error?: string; success: boolean } };

/**
 * A step between claiming a target and finishing it. An error becomes the
 * outcome, so the last step still marks the target: a thrown one would end the
 * run there and leave the target claimed.
 */
export function failTargetOnError<State extends StepState>(
  logger: LoggerService,
  step: (action: SystemWorkflowActionRequest) => Promise<State>,
  { isSending = false }: { isSending?: boolean } = {},
): (action: SystemWorkflowActionRequest) => Promise<State> {
  return async (action) => {
    try {
      return await step(action);
    } catch (error: unknown) {
      const { campaignId, organizationId, targetId, ...rest } = readRecord(
        Object.keys(readRecord(action.input.state)).length > 0
          ? action.input.state
          : action.input,
      );
      logger.error('Campaign target step failed', {
        campaignId,
        error,
        targetId,
      });
      const reason =
        error instanceof HttpException ? error.message : NOT_PREPARED_MESSAGE;
      return {
        ...rest,
        campaignId,
        organizationId,
        outcome: {
          error: isSending ? INTERRUPTED_MESSAGE : reason,
          success: false,
        },
        targetId,
      } as unknown as State;
    }
  };
}
