import { isRecord } from '@genfeedai/utils/data/extract.util';
import type { SchedulerClient } from '@mcp/services/client/scheduler.client';
import { logMcpFailure } from '@mcp/services/mcp-failure-log.util';
import {
  confirmationRequiredToolResult,
  type McpPolicyPreview,
} from '@mcp/tools/mcp-tool-error';

const CONTROL_TOOL_NAME = 'control_scheduled_release';
const RELEASE_TOOL_NAME = 'create_scheduled_release';

type PreviewClient = {
  scheduler: Pick<SchedulerClient, 'previewReleasePolicyHolds'>;
};

type PreviewContext = { client: PreviewClient; logger: PreviewLogger };

type ConversationConfirmation = {
  args: Record<string, unknown>;
  isConversationConfirmed: boolean;
  isMemberApprovalCall: boolean;
  /** Set when the call stops here and the agent must ask the person first. */
  result?: ReturnType<typeof confirmationRequiredToolResult>;
};

type PreviewLogger = { warn(message: string, error?: unknown): void };

function readTitle(release: unknown): string | null {
  return isRecord(release) && typeof release.title === 'string'
    ? release.title
    : null;
}

/**
 * What the brand Policy would do to a publishing call, read before the person
 * is asked to confirm it. Only a release that schedules or a publish-now,
 * resume or dated reopen of one can be held, so any other call is not
 * previewed (undefined). A preview that fails is reported as unavailable, never
 * as "no hold": the person is told the check did not run.
 */
export async function previewPolicyHolds(
  client: PreviewClient,
  name: string,
  args: Record<string, unknown> | undefined,
  logger: PreviewLogger,
): Promise<McpPolicyPreview | undefined> {
  try {
    if (name === RELEASE_TOOL_NAME) {
      const releases = Array.isArray(args?.releases)
        ? args.releases
        : args?.release === undefined
          ? []
          : [args.release];
      if (releases.length === 0) return undefined;
      return {
        holds: await client.scheduler.previewReleasePolicyHolds({ releases }),
        kind: 'checked',
        titles: releases.map(readTitle),
      };
    }
    const action = args?.action;
    if (
      name === CONTROL_TOOL_NAME &&
      typeof args?.releaseId === 'string' &&
      (action === 'publish-now' || action === 'resume' || action === 'reopen')
    ) {
      return {
        holds: await client.scheduler.previewReleasePolicyHolds({
          action,
          releaseId: args.releaseId,
          ...(typeof args.scheduledDate === 'string'
            ? { scheduledDate: args.scheduledDate }
            : {}),
        }),
        kind: 'checked',
      };
    }
    return undefined;
  } catch (error: unknown) {
    logMcpFailure(
      logger,
      'warn',
      'Could not preview the brand Policy holds',
      error,
    );
    return { kind: 'unavailable' };
  }
}

/**
 * The answer to a publishing call that is not confirmed yet. The person's yes
 * clears a review-type Policy hold, so it names the holds up front instead of
 * releasing them unseen.
 */
export async function unconfirmedResult(
  context: PreviewContext,
  name: string,
  args: Record<string, unknown> | undefined,
  invalid: Parameters<typeof confirmationRequiredToolResult>[1],
) {
  return confirmationRequiredToolResult(
    name,
    invalid,
    await previewPolicyHolds(context.client, name, args, context.logger),
  );
}

/** Whether a previewed call waits for a person's own approval on its brand. */
function requiresMemberApproval(
  preview: McpPolicyPreview | undefined,
): boolean {
  return (
    preview?.kind === 'checked' &&
    preview.holds.some(({ rule }) => rule === 'member_approval_required')
  );
}

/**
 * Whether the agent's `confirmed` flag counts for a publishing call. It does
 * not on a brand that requires a person's own approval: that call waits for
 * Approve. An unconfirmed call a review card will show is left to the card.
 */
export async function readConversationConfirmation(
  context: PreviewContext,
  name: string,
  args: Record<string, unknown> | undefined,
  call: {
    invalid: Parameters<typeof confirmationRequiredToolResult>[1];
    isCardReview: boolean;
  },
): Promise<ConversationConfirmation> {
  const { confirmed, ...callArgs } = args ?? {};
  const isConfirmed = confirmed === true;
  if (!isConfirmed && call.isCardReview) {
    return {
      args: args ?? {},
      isConversationConfirmed: false,
      isMemberApprovalCall: false,
    };
  }
  const policy = await previewPolicyHolds(
    context.client,
    name,
    callArgs,
    context.logger,
  );
  const isMemberApprovalCall = requiresMemberApproval(policy);
  return {
    args: callArgs,
    isConversationConfirmed: isConfirmed && !isMemberApprovalCall,
    isMemberApprovalCall,
    ...(isConfirmed || isMemberApprovalCall
      ? {}
      : { result: confirmationRequiredToolResult(name, call.invalid, policy) }),
  };
}
