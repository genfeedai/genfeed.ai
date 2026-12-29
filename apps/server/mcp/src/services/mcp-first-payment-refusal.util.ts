import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type { LoggerService } from '@libs/logger/logger.service';
import type { ClientService } from '@mcp/services/client.service';
import { logMcpFailure } from '@mcp/services/mcp-failure-log.util';
import {
  firstPaymentRequiredToolResult,
  isInsufficientCreditsFailure,
  type McpToolErrorResult,
} from '@mcp/tools/mcp-tool-error';

/**
 * A new organization has no free credits, so the first tool that spends one is
 * refused. When the refusal is for credits and the organization never paid,
 * the agent gets the first-payment link instead of a bare "not enough credits",
 * which would send it to a top-up page the organization has no use for yet.
 * A failed account lookup keeps the refusal as it was.
 */
export async function firstPaymentRefusal(
  result: AgentToolResult,
  name: string,
  client: Pick<ClientService, 'executeAgentTool'>,
  logger: Pick<LoggerService, 'warn'>,
): Promise<McpToolErrorResult | null> {
  if (
    result.success ||
    name === 'get_account' ||
    !isInsufficientCreditsFailure(result.error ?? '')
  )
    return null;
  try {
    const account = await client.executeAgentTool('get_account', {});
    const profile =
      account.success && isRecord(account.data)
        ? account.data.profile
        : undefined;
    return isRecord(profile) &&
      profile.needsFirstPayment === true &&
      typeof profile.organizationSlug === 'string'
      ? firstPaymentRequiredToolResult(profile.organizationSlug)
      : null;
  } catch (error: unknown) {
    logMcpFailure(
      logger,
      'warn',
      'Could not check the first payment for a refused tool',
      error,
    );
    return null;
  }
}
