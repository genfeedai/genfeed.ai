import { extractReviewMediaUrls } from '@api/collections/workflows/services/review-gate-media.util';
import type { PendingReviewGateState } from '@api/collections/workflows/services/workflow-executor.types';

/** What a review gate node saves and hands on, for each state of its review. */
export function buildReviewGateNodeOutput(
  pendingApproval: PendingReviewGateState,
  approvalId: string,
  approvalStatus: 'approved' | 'pending' | 'rejected',
  approvedBy?: string,
  approvedAt?: string,
  rejectionReason?: string,
): Record<string, unknown> {
  return {
    approvalId,
    approvalStatus,
    approvedAt: approvedAt ?? null,
    approvedBy: approvedBy ?? null,
    inputCaption: pendingApproval.inputCaption,
    inputMedia: pendingApproval.inputMedia,
    inputMediaUrls: extractReviewMediaUrls(pendingApproval.rawMedia),
    ...(pendingApproval.rawMedia &&
    typeof pendingApproval.rawMedia === 'object' &&
    typeof (pendingApproval.rawMedia as Record<string, unknown>).audioUrl ===
      'string'
      ? { inputType: 'audio' }
      : {}),
    outputCaption:
      approvalStatus === 'approved'
        ? (pendingApproval.rawCaption ?? null)
        : null,
    outputMedia:
      approvalStatus === 'approved' ? (pendingApproval.rawMedia ?? null) : null,
    rejectionReason: rejectionReason ?? null,
    // The handles a continuation reads in memory (`caption`, `media`) are
    // also stored, so a run resumed from this saved result, such as a
    // provider callback, sees the approved values on the same handles.
    ...(approvalStatus === 'approved'
      ? {
          caption: pendingApproval.rawCaption ?? null,
          media: pendingApproval.rawMedia ?? null,
        }
      : {}),
  };
}
