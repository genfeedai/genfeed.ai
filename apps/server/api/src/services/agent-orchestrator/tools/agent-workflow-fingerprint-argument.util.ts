import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';

/**
 * Stored in a publishing approval's arguments: the workflow as it was when the
 * person was asked. No tool declares it, and tool contracts are closed, so a
 * replayed approval carries it in the call context instead.
 */
export const WORKFLOW_FINGERPRINT_PARAMETER = 'workflowFingerprint';

export function moveWorkflowFingerprintArgument(invocation: {
  context: ToolExecutionContext;
  parameters: Record<string, unknown>;
}): { context: ToolExecutionContext; parameters: Record<string, unknown> } {
  const { [WORKFLOW_FINGERPRINT_PARAMETER]: fingerprint, ...parameters } =
    invocation.parameters;
  const { approvedWorkflowFingerprint: _previous, ...context } =
    invocation.context;
  return {
    context:
      typeof fingerprint === 'string'
        ? { ...context, approvedWorkflowFingerprint: fingerprint }
        : context,
    parameters,
  };
}

export function workflowChangedRefusal(): {
  kind: 'return';
  result: AgentToolResult;
} {
  return {
    kind: 'return',
    result: {
      creditsUsed: 0,
      error:
        'The workflow changed after this was approved, so nothing ran and nothing was scheduled. Request it again to approve the current version.',
      success: false,
    },
  };
}
