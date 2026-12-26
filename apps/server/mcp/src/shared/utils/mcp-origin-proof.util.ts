import { createHash } from 'node:crypto';

export function createMcpOriginProof(
  serviceApiKey: string | undefined,
): string | undefined {
  if (!serviceApiKey) {
    return undefined;
  }
  return createHash('sha256').update(serviceApiKey).digest('base64url');
}

/**
 * Added only to a YouTube call whose approval the member answered Approve on.
 * It names that approval, so a proof for one call never clears another.
 */
export function createMcpYoutubeApprovalProof(
  serviceApiKey: string | undefined,
  approvalId: string,
): string | undefined {
  if (!serviceApiKey || !approvalId) {
    return undefined;
  }
  const digest = createHash('sha256')
    .update(`${serviceApiKey}:youtube-approved:${approvalId}`)
    .digest('base64url');
  return `${approvalId}.${digest}`;
}

/** Added only to a call the person confirmed in the conversation. */
export function createMcpConfirmationProof(
  serviceApiKey: string | undefined,
): string | undefined {
  if (!serviceApiKey) {
    return undefined;
  }
  return createHash('sha256')
    .update(`${serviceApiKey}:confirmed-in-conversation`)
    .digest('base64url');
}

/**
 * Added only to the answer a person gave to a workflow review. It names the
 * run, the step and the decision, so it never clears another review.
 */
export function createMcpWorkflowReviewProof(
  serviceApiKey: string | undefined,
  executionId: string,
  nodeId: string,
  isApproved: boolean,
): string | undefined {
  if (!serviceApiKey) {
    return undefined;
  }
  return createHash('sha256')
    .update(
      `${serviceApiKey}:workflow-review:${JSON.stringify([executionId, nodeId, isApproved])}`,
    )
    .digest('base64url');
}
