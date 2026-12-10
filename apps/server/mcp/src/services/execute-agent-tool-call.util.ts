import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { agentToolTimeoutMs } from '@mcp/services/agent-tool-timeouts';
import type { ClientService } from '@mcp/services/client.service';
import type { McpLocalTurn } from '@mcp/services/mcp-local-turn.util';

/**
 * Runs one agent-executor tool through the API. Brand and account cards show
 * the brand's logo, and an approved approval or a local turn rides along as the
 * call context. Generation tools get the longer generation timeout.
 */
export function executeAgentToolCall(
  client: Pick<ClientService, 'executeAgentTool'>,
  name: string,
  args: Record<string, unknown>,
  approvedApprovalId: string | undefined,
  localTurn: McpLocalTurn | undefined,
): Promise<AgentToolResult> {
  const needsLogo = name === 'get_brands' || name === 'get_account';
  const hasContext = Boolean(approvedApprovalId || localTurn);

  const timeoutMs = agentToolTimeoutMs(name);

  return client.executeAgentTool(
    name,
    needsLogo ? { ...args, includeLogo: true } : args,
    hasContext
      ? { ...(approvedApprovalId ? { approvedApprovalId } : {}), ...localTurn }
      : undefined,
    ...(timeoutMs === undefined ? [] : [timeoutMs]),
  );
}
