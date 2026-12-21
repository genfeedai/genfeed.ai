import {
  getActionOriginContext,
  normalizeActionOrigin,
  withActionOriginMetadata,
} from '@api/action-origin/action-origin.context';
import {
  ActionOrigin,
  PublishApprovalMethod,
  readPublishApprovalMethod,
} from '@genfeedai/contracts';
import {
  type GenerationEntry,
  parseGenerationEntry,
} from '@genfeedai/contracts/interfaces/content/generation-entry.interface';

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

/** How much each way of saying yes vouches for a held post. */
const CONFIRMATION_RANKS: Partial<Record<PublishApprovalMethod, number>> = {
  [PublishApprovalMethod.APP]: 3,
  [PublishApprovalMethod.CARD]: 2,
  [PublishApprovalMethod.AGENT_REPORTED]: 1,
};

/**
 * How much the request in flight vouches for a held post: 3 when a member made
 * it in the app, 2 when they pressed Approve on a card, 1 when an MCP client
 * reported their yes, 0 otherwise. A reused approval only ever moves up this
 * scale.
 */
export function readCurrentConfirmationRank(): number {
  return readProvenanceConfirmationRank(getActionOriginContext());
}

/** The same rank, for what an approval's provenance recorded. */
export function readProvenanceConfirmationRank(provenance: unknown): number {
  return CONFIRMATION_RANKS[readPublishApprovalMethod(provenance)] ?? 0;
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

/** Where the call that minted an approval entered: an MCP client, the API, a chat app or the app. */
export function readProvenanceGenerationEntry(
  provenance: unknown,
): GenerationEntry | undefined {
  return provenance !== null &&
    typeof provenance === 'object' &&
    !Array.isArray(provenance)
    ? parseGenerationEntry(
        (provenance as Record<string, unknown>).generationEntry,
      )
    : undefined;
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
  const generationEntry = readProvenanceGenerationEntry(provenance);
  return withActionOriginMetadata(provenance, {
    ...(generationEntry ? { generationEntry } : {}),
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

/** Whether a person approved this themselves, in the app or on a card. */
export function isProvenanceMemberApproval(provenance: unknown): boolean {
  const method = readPublishApprovalMethod(provenance);
  return (
    method === PublishApprovalMethod.APP ||
    method === PublishApprovalMethod.CARD
  );
}

/** {@link isProvenanceMemberApproval} for the request being served. */
export function isCurrentMemberApproval(): boolean {
  return isProvenanceMemberApproval(getActionOriginContext());
}
