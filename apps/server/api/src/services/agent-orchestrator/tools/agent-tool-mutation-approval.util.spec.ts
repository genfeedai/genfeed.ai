import { moveUndeclaredBrandArgument } from '@api/services/agent-orchestrator/tools/agent-tool-brand-argument.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { hasTrustedMutationApproval } from '@api/services/agent-orchestrator/tools/agent-tool-mutation-approval.util';
import { buildLogicalWriteKey } from '@genfeedai/actions/server';
import { type McpApproval, McpApprovalStatus } from '@genfeedai/prisma';
import { describe, expect, it } from 'vitest';

const CALLER: ToolExecutionContext = {
  approvedApprovalId: 'apr-1',
  organizationId: 'org-1',
  userId: 'user-1',
};

/** The approval MCP stores: the arguments as the caller sent them. */
function approvalOf(args: Record<string, unknown>): McpApproval {
  return {
    arguments: args,
    id: 'apr-1',
    idempotencyKey: buildLogicalWriteKey({
      arguments: args,
      organizationId: CALLER.organizationId,
      toolName: 'trash_assets',
      userId: CALLER.userId,
    }),
    isDeleted: false,
    status: McpApprovalStatus.APPROVED,
    toolName: 'trash_assets',
    userId: CALLER.userId,
  } as McpApproval;
}

/** Redeems the approval the way the executor does: brand moved to scope first. */
function redeem(approval: McpApproval, sent: Record<string, unknown>) {
  const { context, parameters } = moveUndeclaredBrandArgument('trash_assets', {
    context: CALLER,
    parameters: sent,
  });
  return () =>
    hasTrustedMutationApproval('trash_assets', parameters, context, approval);
}

describe('approval of a Library action that names its brand', () => {
  const approved = { assetIds: ['a1'], brandId: 'brand-1' };

  it('runs the approved call once its brand moves to the call scope', () => {
    expect(redeem(approvalOf(approved), approved)()).toBe(true);
  });

  it('refuses the approval for another brand', () => {
    expect(
      redeem(approvalOf(approved), { ...approved, brandId: 'brand-2' }),
    ).toThrow('Approval does not authorize this exact tool invocation');
  });

  it('refuses the approval when the call names no brand', () => {
    expect(redeem(approvalOf(approved), { assetIds: ['a1'] })).toThrow(
      'Approval does not authorize this exact tool invocation',
    );
  });

  it('still runs an approval that named no brand', () => {
    const brandless = { assetIds: ['a1'] };
    expect(redeem(approvalOf(brandless), brandless)()).toBe(true);
  });
});
