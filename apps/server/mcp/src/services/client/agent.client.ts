import type {
  AgentToolResult,
  AgentUntrustedContentGateResult,
} from '@genfeedai/contracts/interfaces';
import { AGENT_UNTRUSTED_CONTENT_GATE_OUTCOMES } from '@genfeedai/contracts/interfaces';
import { agentToolTimeoutRecovery } from '@mcp/services/agent-tool-timeouts';
import type {
  McpApprovalCreateOptions,
  McpApprovalDecision,
  McpApprovalResource,
  McpPublishApproval,
} from '@mcp/shared/interfaces/approval.interface';
import { McpGenerationTimeoutError } from '@mcp/tools/mcp-tool-error';
import type { BaseApiClient } from './base-api-client';

/**
 * Agent-tool proxying and the human-in-the-loop approval lifecycle for mutating
 * MCP tool calls.
 */
export class AgentClient {
  constructor(private readonly base: BaseApiClient) {}

  executeAgentTool(
    name: string,
    parameters: Record<string, unknown>,
    context?: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<AgentToolResult> {
    this.base.logger.debug(`Proxying agent tool ${name}`);

    return this.base.request(
      `executing agent tool ${name}`,
      async (http) => {
        const url = `/agent-tools/${encodeURIComponent(name)}/execute`;
        const body = { context, parameters };
        // A tool slower than the client default (a brand scan) passes its
        // own budget so the agent never sees a timeout for work that lands.
        const response = timeoutMs
          ? await http.post(url, body, { timeout: timeoutMs })
          : await http.post(url, body);
        return response.data as AgentToolResult;
      },
      (error) => {
        const recovery = agentToolTimeoutRecovery(name);
        if (
          recovery &&
          (this.base.isTimeout(error) || error.response?.status === 408)
        ) {
          const isStatusRead =
            name === 'transform_media' &&
            parameters.operation === 'transform_status';
          throw new McpGenerationTimeoutError(
            isStatusRead
              ? 'The status check timed out. Repeat check_job with the same job ID. Do not start a new transform.'
              : recovery,
            isStatusRead,
          );
        }
        return this.base.failWithDetail(`Failed to execute ${name}`)(error);
      },
    );
  }

  /** Whether the call would publish, now or on a schedule (needs Approve). */
  readPublishApproval(
    name: string,
    parameters: Record<string, unknown>,
  ): Promise<McpPublishApproval> {
    return this.base.request(
      `checking whether ${name} publishes`,
      async (http) => {
        const response = await http.post(
          `/agent-tools/${encodeURIComponent(name)}/publish-approval`,
          { parameters },
        );
        const result = response.data as McpPublishApproval | undefined;
        // An answer that says nothing must not let the call run.
        if (typeof result?.requiresApproval !== 'boolean') {
          throw new Error(`Could not check whether ${name} publishes`);
        }
        return result;
      },
      this.base.failWithDetail(`Failed to check whether ${name} publishes`),
    );
  }

  evaluateMcpToolResult(
    name: string,
    content: string,
    isPartial = false,
  ): Promise<AgentUntrustedContentGateResult> {
    return this.base.request(
      `classifying MCP result ${name}`,
      async (http) => {
        try {
          const response = await http.post(
            `/agent-tools/${encodeURIComponent(name)}/result-gate`,
            { content, ...(isPartial ? { isPartial } : {}) },
          );
          const result = response.data as
            | AgentUntrustedContentGateResult
            | undefined;
          if (
            !result ||
            typeof result.content !== 'string' ||
            !AGENT_UNTRUSTED_CONTENT_GATE_OUTCOMES.some(
              (outcome) => outcome === result.outcome,
            )
          )
            throw new Error('Invalid MCP result classification');
          return result;
        } catch {
          // The shared request logger must never see upstream bodies/error details.
          throw new Error('MCP result classification unavailable');
        }
      },
      this.base.failWith('MCP result classification unavailable'),
    );
  }

  /**
   * Persist a PENDING approval for a mutating MCP tool call. The API notifies a
   * reviewer; nothing executes until the approval is resolved.
   */
  createApproval(
    toolName: string,
    args: Record<string, unknown>,
    options: McpApprovalCreateOptions = {},
  ): Promise<McpApprovalResource> {
    return this.base.request(
      `creating approval for ${toolName}`,
      async (http) => {
        const response = await http.post('/mcp-approvals', {
          arguments: args,
          ...(options.isRecentRunIncluded ? { isRecentRunIncluded: true } : {}),
          toolName,
        });
        const approval = response.data?.data as McpApprovalResource;
        if (toolName !== 'generate') return approval;
        const priced = await http.get(
          `/mcp-approvals/${encodeURIComponent(approval.id)}/pricing`,
        );
        const pricing = this.base.unwrapAttributes(priced);
        return {
          ...approval,
          generationQuote: {
            ...(typeof pricing.maximumCredits === 'number'
              ? { maximumCredits: pricing.maximumCredits }
              : {}),
            ...(typeof pricing.pricingSummary === 'string'
              ? { pricingSummary: pricing.pricingSummary }
              : {}),
            credits:
              pricing.quoteStatus === 'available' &&
              typeof pricing.estimatedCredits === 'number'
                ? pricing.estimatedCredits
                : null,
            isAvailable: pricing.quoteStatus === 'available',
            modelKey:
              typeof pricing.modelKey === 'string' ? pricing.modelKey : null,
          },
        };
      },
      this.base.failWithDetail(`Failed to create approval for ${toolName}`),
    );
  }

  /**
   * Whether this member's credit-spending calls must wait in the approvals queue
   * ("Require approval for MCP requests": organization policy plus the member's own
   * setting). Any failure reads as required, so a lookup can never waive an approval.
   */
  isApprovalRequired(): Promise<boolean> {
    return this.base.request(
      'reading the MCP approval policy',
      async (http) => {
        const response = await http.get('/mcp-approvals/policy');
        return response.data?.data?.isApprovalRequired !== false;
      },
      () => true,
    );
  }

  getApproval(approvalId: string): Promise<McpApprovalResource | null> {
    return this.base.request(
      `fetching approval ${approvalId}`,
      async (http) => {
        const response = await http.get(
          `/mcp-approvals/${encodeURIComponent(approvalId)}`,
        );
        return (response.data?.data as McpApprovalResource) ?? null;
      },
      this.base.failWithDetail('Failed to fetch approval'),
    );
  }

  /**
   * Resolve an approval (atomic CLAIM on the API: PENDING -> APPROVED/DECLINED).
   * Throws if the approval was already resolved, which is what lets the caller
   * gate tool execution on a successful claim. The optional `result` is accepted
   * for completeness, but the MCP flow persists the execution outcome separately
   * via {@link attachApprovalResult} after the tool has run.
   */
  resolveApproval(
    approvalId: string,
    decision: McpApprovalDecision,
    result?: Record<string, unknown>,
  ): Promise<McpApprovalResource> {
    return this.base.request(
      `resolving approval ${approvalId}`,
      async (http) => {
        const response = await http.post(
          `/mcp-approvals/${encodeURIComponent(approvalId)}/resolve`,
          { decision, ...(result ? { result } : {}) },
        );
        return response.data?.data as McpApprovalResource;
      },
      this.base.failWithDetail('Failed to resolve approval'),
    );
  }

  /**
   * Record the requester's answer to an approval prompt shown in their MCP
   * client (#9647). The API accepts it only with the MCP server's origin proof
   * and only from the member who asked for the action.
   */
  confirmApproval(
    approvalId: string,
    decision: McpApprovalDecision,
    excludedIndexes: readonly number[] = [],
  ): Promise<McpApprovalResource> {
    return this.base.request(
      `confirming approval ${approvalId}`,
      async (http) => {
        const response = await http.post(
          `/mcp-approvals/${encodeURIComponent(approvalId)}/confirm`,
          {
            decision,
            ...(excludedIndexes.length > 0 && { excludedIndexes }),
          },
        );
        return response.data?.data as McpApprovalResource;
      },
      this.base.failWithDetail('Failed to confirm approval'),
    );
  }

  /**
   * Claim an APPROVED approval for its single execution (an atomic fence on
   * the API: unclaimed and without an outcome). Direct-dispatch tools have no
   * other fence, so they claim before running; `false` means another caller
   * already ran or is running it.
   */
  claimApprovalExecution(approvalId: string): Promise<boolean> {
    return this.base.request(
      `claiming approval ${approvalId}`,
      async (http) => {
        const response = await http.post(
          `/mcp-approvals/${encodeURIComponent(approvalId)}/claim`,
        );
        return response.data?.data?.isClaimed === true;
      },
      this.base.failWithDetail('Failed to claim approval'),
    );
  }

  /**
   * Attach the tool execution result (or error) to an already-APPROVED approval.
   * Called after the approval has been atomically claimed via {@link resolveApproval}
   * and the tool has run, so the audit record reflects the outcome.
   */
  attachApprovalResult(
    approvalId: string,
    result: Record<string, unknown>,
  ): Promise<McpApprovalResource> {
    return this.base.request(
      `attaching result to approval ${approvalId}`,
      async (http) => {
        const response = await http.post(
          `/mcp-approvals/${encodeURIComponent(approvalId)}/result`,
          { result },
        );
        return response.data?.data as McpApprovalResource;
      },
      this.base.failWithDetail('Failed to attach approval result'),
    );
  }
}
