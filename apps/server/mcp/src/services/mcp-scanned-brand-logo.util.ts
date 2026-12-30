import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type { LoggerService } from '@libs/logger/logger.service';
import type { ClientService } from '@mcp/services/client.service';
import { logMcpFailure } from '@mcp/services/mcp-failure-log.util';

/**
 * A website scan names the logo by its address on the scanned site, which a
 * card may not load. The scan also saved that logo to the brand, so the card
 * gets the saved copy. A failed read leaves the scan as it was.
 */
export async function withScannedBrandLogo(
  result: AgentToolResult,
  client: Pick<ClientService, 'executeAgentTool'>,
  logger: Pick<LoggerService, 'warn'>,
): Promise<AgentToolResult> {
  const { data } = result;
  if (
    !result.success ||
    !isRecord(data) ||
    data.status !== 'scanned' ||
    typeof data.brandId !== 'string'
  ) {
    return result;
  }
  try {
    const read = await client.executeAgentTool('get_brands', {
      brand: data.brandId,
      includeLogo: true,
    });
    const brand = isRecord(read.data) ? read.data.brand : undefined;
    return isRecord(brand) && isRecord(brand.logo)
      ? { ...result, data: { ...data, logo: brand.logo } }
      : result;
  } catch (error: unknown) {
    logMcpFailure(
      logger,
      'warn',
      'Could not read the logo of a scanned brand',
      error,
    );
    return result;
  }
}
