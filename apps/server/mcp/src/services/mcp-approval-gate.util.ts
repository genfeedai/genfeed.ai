import {
  canStartPublishingSchedule,
  getToolByName,
  isMcpAgentConfirmedTool,
  isMcpApprovalSkippable,
  requiresMcpApproval,
} from '@genfeedai/actions';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type { ClientService } from '@mcp/services/client.service';

/** The argument the API reads an approved workflow fingerprint from. */
const WORKFLOW_FINGERPRINT_ARGUMENT = 'workflowFingerprint';

/**
 * Whether a tool call is approval-gated by its declaration alone. Only posting, media
 * generation and deletion can be (`requiresMcpApproval`), minus release drafts that cannot
 * dispatch publishing. The API still validates their arguments, actor, brand and key permissions.
 */
export function isMcpApprovalGated(
  name: string,
  args?: Record<string, unknown>,
): boolean {
  if (name === 'create_scheduled_release' && args) {
    // A batch is a draft only when every release in it is.
    const releases = Array.isArray(args.releases)
      ? args.releases
      : [args.release];
    if (releases.length > 0 && releases.every(isUndatedDraftRelease)) {
      return false;
    }
  }
  return requiresMcpApproval(getToolByName(name));
}

/**
 * Whether this call publishes or deletes and so needs the person's yes in the conversation:
 * a dated release, a change to one, publish-now or resume, an article publication, or the
 * deletion of a post or Library asset. Undated drafts, cancel and pause run without it.
 */
export function requiresMcpAgentConfirmation(
  name: string,
  args?: Record<string, unknown>,
): boolean {
  if (!isMcpAgentConfirmedTool(name)) return false;
  if (name === 'manage_post_follow_up') return args?.operation !== 'list';
  if (name === 'control_scheduled_release') {
    return (
      args?.action === 'publish-now' ||
      args?.action === 'resume' ||
      (args?.action === 'reopen' && Boolean(args.scheduledDate))
    );
  }
  return isMcpApprovalGated(name, args);
}

/** A release that is a draft and carries no time to publish at. */
function isUndatedDraftRelease(release: unknown): boolean {
  return (
    isRecord(release) &&
    (release.status === undefined || release.status === 'draft') &&
    !release.scheduledDate &&
    Array.isArray(release.targets) &&
    release.targets.every((target) => isRecord(target) && !target.scheduledDate)
  );
}

/**
 * Whether an already-queued approval may still be run. Calls queued before the
 * approval scope narrowed to posting and media generation (brand creation, drafts,
 * paid reads) stay redeemable; a read tool, which has neither a write policy nor a
 * cost, never is.
 */
export function isMcpApprovalRedeemable(name: string): boolean {
  const tool = getToolByName(name);
  return (
    tool !== undefined &&
    (tool.mutationPolicy !== undefined || (tool.creditCost ?? 0) > 0)
  );
}

/**
 * Whether this call must wait in the approvals queue. A credit spender runs straight away
 * once the organization and the member have both turned "Require approval for MCP
 * requests" off; the API still checks credits and quotes. Publishing tools are never
 * queued: the agent confirms them with the person instead. Other gated writes are never
 * waived, and a failed policy lookup keeps the approval.
 */
export async function requiresMcpToolApproval(
  client: Pick<ClientService, 'isApprovalRequired'>,
  name: string,
  args?: Record<string, unknown>,
): Promise<boolean> {
  // Publishing is confirmed in the agent (`requiresMcpAgentConfirmation`), never queued.
  if (isMcpAgentConfirmedTool(name)) return false;
  if (!isMcpApprovalGated(name, args)) return false;
  return !isMcpApprovalSkippable(name) || (await client.isApprovalRequired());
}

/**
 * A call that would put publishing on a schedule waits for Approve, like the
 * agent's own approval card. The queued arguments carry the workflow as it is
 * now; a fingerprint the caller sent is never used.
 */
export async function readMcpScheduleApproval(
  client: Pick<ClientService, 'readScheduleApproval'>,
  name: string,
  args: Record<string, unknown> | undefined,
): Promise<{
  args: Record<string, unknown> | undefined;
  isRequired: boolean;
}> {
  if (!canStartPublishingSchedule(name)) return { args, isRequired: false };
  const { [WORKFLOW_FINGERPRINT_ARGUMENT]: _sent, ...sent } = args ?? {};
  const { requiresApproval, workflowFingerprint } =
    await client.readScheduleApproval(name, sent);
  return {
    args: workflowFingerprint
      ? { ...sent, [WORKFLOW_FINGERPRINT_ARGUMENT]: workflowFingerprint }
      : sent,
    isRequired: requiresApproval,
  };
}

/** Whether an approved schedule's workflow differs from what was approved. */
export async function hasScheduledWorkflowChanged(
  client: Pick<ClientService, 'readScheduleApproval'>,
  name: string,
  approvedArgs: Record<string, unknown>,
): Promise<boolean> {
  const approved = approvedArgs[WORKFLOW_FINGERPRINT_ARGUMENT];
  if (typeof approved !== 'string') return false;
  const current = await readMcpScheduleApproval(client, name, approvedArgs);
  return current.args?.[WORKFLOW_FINGERPRINT_ARGUMENT] !== approved;
}
