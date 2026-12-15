import {
  buildApprovalProvenance,
  readCurrentConfirmationRank,
  readProvenanceConfirmationRank,
} from '@api/publish-approvals/publish-approval-action-origin';
import type {
  ApprovalPost,
  PublishApprovalContractCodec,
  PublishApprovalRow,
} from '@api/publish-approvals/publish-approval-contract.codec';
import {
  type ApprovalMediaGateOutcome,
  withMediaWarningProvenance,
} from '@api/publish-approvals/publish-approval-media-gate';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  PersistedReviewDecision,
  PublishApprovalStatus,
} from '@genfeedai/contracts';
import type { CreatePostPublishApprovalParams } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';
import { ConflictException } from '@nestjs/common';

export const ACTIVE_APPROVAL_STATUSES = [
  PublishApprovalStatus.APPROVED,
  PublishApprovalStatus.QUEUED,
  PublishApprovalStatus.EXECUTING,
  PublishApprovalStatus.FAILED,
] as const;

const ACTIVATABLE_APPROVAL_STATUSES = [
  ...ACTIVE_APPROVAL_STATUSES,
  PublishApprovalStatus.PUBLISHED,
] as const;

type ReuseClient = Pick<Prisma.TransactionClient, 'post' | 'publishApproval'>;

async function activatePostApproval(
  post: ApprovalPost,
  approval: PublishApprovalRow,
  client: ReuseClient,
): Promise<void> {
  const activated = await client.post.updateMany({
    data: {
      publishApprovalId: approval.id,
      reviewDecision: PersistedReviewDecision.APPROVED,
      reviewVersionPinId: approval.artifactVersionPinId,
    },
    where: scopedWhere(post.organizationId, {
      id: post.id,
      publishApprovals: {
        some: {
          id: approval.id,
          organizationId: approval.organizationId,
          status: { in: [...ACTIVATABLE_APPROVAL_STATUSES] },
        },
      },
    }),
  });
  if (activated.count !== 1) {
    throw new ConflictException(
      'The matching approval is no longer eligible for activation.',
    );
  }
}

/**
 * A reused approval keeps the provenance it was minted with, and the claim
 * check reads that. When this attempt passed the hold with a stronger
 * confirmation than the stored one (a member in the app or on a card, or an MCP
 * publish the person confirmed), record it, or the post stays held at the claim.
 * Never lowers a confirmation the approval already carries.
 */
async function refreshProvenance(input: {
  approval: PublishApprovalRow;
  client: ReuseClient;
  codec: PublishApprovalContractCodec;
  mediaWarnings: ApprovalMediaGateOutcome;
  params: CreatePostPublishApprovalParams<Prisma.TransactionClient>;
}): Promise<PublishApprovalRow> {
  const { approval, codec, params } = input;
  if (
    readCurrentConfirmationRank() <=
    readProvenanceConfirmationRank(approval.provenance)
  ) {
    return approval;
  }
  const {
    mediaAssessmentReasons: _staleReasons,
    mediaReadinessWarnings: _staleWarnings,
    ...stored
  } = codec.toInterface(approval).provenance;
  const provenance = codec.toJson(
    buildApprovalProvenance(
      withMediaWarningProvenance(
        { ...stored, ...(params.provenance ?? {}) },
        input.mediaWarnings,
      ),
      params.actorUserId,
    ),
  );
  await input.client.publishApproval.update({
    data: { provenance },
    where: scopedWhere(approval.organizationId, { id: approval.id }),
  });
  return { ...approval, provenance } as PublishApprovalRow;
}

/** An approval for the same scope is reused: activate it, and record a stronger confirmation on it. */
export const reuseApproval = traced(
  'reuseApproval',
  async (input: {
    approval: PublishApprovalRow;
    client: ReuseClient;
    codec: PublishApprovalContractCodec;
    mediaWarnings: ApprovalMediaGateOutcome;
    params: CreatePostPublishApprovalParams<Prisma.TransactionClient>;
    post: ApprovalPost;
  }): Promise<PublishApprovalRow> => {
    await activatePostApproval(input.post, input.approval, input.client);
    return refreshProvenance(input);
  },
);
