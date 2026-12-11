import {
  getActionOriginContext,
  normalizeActionOrigin,
  withActionOriginMetadata,
} from '@api/action-origin/action-origin.context';
import { ActionOrigin } from '@genfeedai/contracts';

export function buildApprovalProvenance(
  provenance: Record<string, unknown> | undefined,
  actorUserId: string,
): Record<string, unknown> {
  const context = getActionOriginContext();
  return withActionOriginMetadata(
    {
      contractVersion: 1,
      source: 'typed-publish-approval',
      ...(provenance ?? {}),
    },
    {
      ...context,
      actorUserId: context.actorUserId ?? actorUserId,
    },
  );
}

export function readApprovalOrigin(): ReturnType<typeof normalizeActionOrigin> {
  return getActionOriginContext().origin;
}

/** The origin recorded on an approval's provenance when it was minted. */
export function readProvenanceOrigin(
  provenance: unknown,
): ReturnType<typeof normalizeActionOrigin> {
  return normalizeActionOrigin(
    provenance !== null &&
      typeof provenance === 'object' &&
      !Array.isArray(provenance)
      ? (provenance as Record<string, unknown>).origin
      : undefined,
  );
}

/** Only a request an interactive member made in the app counts as a human approval. */
export function isInteractiveApprovalOrigin(
  origin: ReturnType<typeof normalizeActionOrigin>,
): boolean {
  return origin === ActionOrigin.UI;
}

/**
 * Origins whose publishes the brand Policy binds at the approval (#7339): a
 * workflow or an MCP client publishing without a member in the app. Agent
 * runs are bound earlier, where the agent decides to publish.
 */
export function isPolicyBoundApprovalOrigin(
  origin: ReturnType<typeof normalizeActionOrigin>,
): boolean {
  return origin === ActionOrigin.WORKFLOW || origin === ActionOrigin.MCP;
}

/** Whether this request is an MCP publish the person confirmed in the conversation. */
export function isConfirmedInConversation(): boolean {
  return getActionOriginContext().isConfirmedInConversation === true;
}

/** Whether an approval was minted by an MCP publish the person confirmed. */
export function readProvenanceConfirmed(provenance: unknown): boolean {
  return (
    provenance !== null &&
    typeof provenance === 'object' &&
    !Array.isArray(provenance) &&
    (provenance as Record<string, unknown>).isConfirmedInConversation === true
  );
}

/**
 * How much a publish approval vouches for a held post: 2 when a member made it
 * in the app, 1 when the person confirmed an MCP publish in the conversation,
 * 0 otherwise. A reused approval only ever moves up this scale.
 */
export function approvalConfirmationRank(
  origin: ReturnType<typeof normalizeActionOrigin>,
  isConfirmed: boolean,
): 0 | 1 | 2 {
  if (isInteractiveApprovalOrigin(origin)) return 2;
  return isConfirmed ? 1 : 0;
}

/** The confirmation rank of the request in flight. */
export function readCurrentConfirmationRank(): 0 | 1 | 2 {
  return approvalConfirmationRank(
    readApprovalOrigin(),
    isConfirmedInConversation(),
  );
}

/** The confirmation rank recorded on an approval's provenance. */
export function readProvenanceConfirmationRank(provenance: unknown): 0 | 1 | 2 {
  return approvalConfirmationRank(
    readProvenanceOrigin(provenance),
    readProvenanceConfirmed(provenance),
  );
}

/** The MCP approval a member answered Approve on for the YouTube call that minted an approval. */
export function readProvenanceYoutubeApprovalId(
  provenance: unknown,
): string | undefined {
  if (
    provenance === null ||
    typeof provenance !== 'object' ||
    Array.isArray(provenance)
  ) {
    return undefined;
  }
  const id = (provenance as Record<string, unknown>).youtubeApprovalId;
  return typeof id === 'string' && id.length > 0 ? id : undefined;
}

/** Whether an approval was minted by the in-app agent after the member pressed Approve in the thread. */
export function readProvenanceThreadConfirmed(provenance: unknown): boolean {
  return (
    provenance !== null &&
    typeof provenance === 'object' &&
    !Array.isArray(provenance) &&
    (provenance as Record<string, unknown>).isMemberConfirmedInThread === true
  );
}

export function restoreApprovalProvenance(
  provenance: Record<string, unknown>,
  actorUserId: string,
): Record<string, unknown> {
  return withActionOriginMetadata(provenance, {
    actorUserId:
      typeof provenance.actorUserId === 'string'
        ? provenance.actorUserId
        : actorUserId,
    ...(typeof provenance.apiKeyId === 'string'
      ? { apiKeyId: provenance.apiKeyId }
      : {}),
    ...(provenance.isConfirmedInConversation === true
      ? { isConfirmedInConversation: true }
      : {}),
    ...(provenance.isMemberConfirmedInThread === true
      ? { isMemberConfirmedInThread: true }
      : {}),
    ...(typeof provenance.youtubeApprovalId === 'string'
      ? { youtubeApprovalId: provenance.youtubeApprovalId }
      : {}),
    origin: normalizeActionOrigin(provenance.origin),
  });
}
