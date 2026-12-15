import { ActionOrigin } from './action-origin.enum';

/**
 * How the yes behind a publish approval was given. Derived from the provenance
 * the server stamped on the approval, so a yes an agent reported is never shown
 * as one the person gave in Genfeed.
 */
export enum PublishApprovalMethod {
  /** A member approved it in the Genfeed app. */
  APP = 'app',
  /** A member pressed Approve on a card, in their own client or a Genfeed thread. */
  CARD = 'card',
  /** An MCP client said the person confirmed in the conversation. */
  AGENT_REPORTED = 'agent_reported',
  /** An agent published with no recorded yes. */
  AGENT = 'agent',
  WORKFLOW = 'workflow',
  /** A request made with an API key or the CLI. */
  API = 'api',
  UNKNOWN = 'unknown',
}

/** Reads how an approval was given from its stored provenance. */
export function readPublishApprovalMethod(
  provenance: unknown,
): PublishApprovalMethod {
  if (
    provenance === null ||
    typeof provenance !== 'object' ||
    Array.isArray(provenance)
  ) {
    return PublishApprovalMethod.UNKNOWN;
  }
  const record = provenance as Record<string, unknown>;
  switch (record.origin) {
    case ActionOrigin.UI:
      return PublishApprovalMethod.APP;
    case ActionOrigin.MCP:
      if (
        typeof record.youtubeApprovalId === 'string' &&
        record.youtubeApprovalId.length > 0
      ) {
        return PublishApprovalMethod.CARD;
      }
      return record.isConfirmedInConversation === true
        ? PublishApprovalMethod.AGENT_REPORTED
        : PublishApprovalMethod.AGENT;
    case ActionOrigin.AGENT:
      return record.isMemberConfirmedInThread === true
        ? PublishApprovalMethod.CARD
        : PublishApprovalMethod.AGENT;
    case ActionOrigin.WORKFLOW:
      return PublishApprovalMethod.WORKFLOW;
    case ActionOrigin.API:
    case ActionOrigin.CLI:
      return PublishApprovalMethod.API;
    default:
      return PublishApprovalMethod.UNKNOWN;
  }
}
