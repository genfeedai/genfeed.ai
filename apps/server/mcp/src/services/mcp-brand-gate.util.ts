import {
  isMcpBrandRequiredTool,
  isMcpBrandRequiredWhenMultipleTool,
  readMcpBrandId,
} from '@genfeedai/actions';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type { ClientService } from '@mcp/services/client.service';
import {
  brandChoiceToolResult,
  brandRequiredToolResult,
} from '@mcp/services/mcp-brand-required-result.util';
import { listCallerBrands } from '@mcp/services/mcp-caller-brands.util';
import { resolveOnboardBrandCall } from '@mcp/tools/onboarding.tool';

type McpBrandGate =
  | { args: Record<string, unknown> | undefined; result?: undefined }
  | {
      args?: undefined;
      result: ReturnType<typeof brandRequiredToolResult>;
    };

/**
 * Rejected before any approval or charge: a generation always names its brand.
 * A draft names its brand when the organization has several; a single brand is
 * bound into the arguments here, so a queued approval and its later redemption
 * carry the same arguments (#10071).
 */
export async function resolveMcpBrandGate(
  client: Pick<ClientService, 'executeAgentTool'>,
  name: string,
  args: Record<string, unknown> | undefined,
): Promise<McpBrandGate> {
  if (isMcpBrandRequiredTool(name) && !readMcpBrandId(args)) {
    return { result: brandRequiredToolResult(await listCallerBrands(client)) };
  }
  if (isMcpBrandRequiredWhenMultipleTool(name) && !readMcpBrandId(args)) {
    const brands = await listCallerBrands(client);
    if (brands && brands.length > 1) {
      return { result: brandChoiceToolResult(brands) };
    }
    if (brands?.length === 1) {
      return { args: { ...args, brandId: brands[0].id } };
    }
  }
  return { args };
}

/** `setup_brand` onboarding from a URL runs the brand-creation agent tool. */
export function routeBrandCreationCall(params: {
  arguments?: Record<string, unknown>;
  name: string;
}): { args: Record<string, unknown>; name: string } {
  const requestedArgs = params.arguments ?? {};
  const onboardInput =
    params.name === 'setup_brand' && requestedArgs.action === 'onboard'
      ? requestedArgs.input
      : undefined;
  const brandCreation =
    isRecord(onboardInput) && onboardInput.action === 'create_from_url'
      ? resolveOnboardBrandCall(onboardInput)
      : null;
  return {
    args: brandCreation?.parameters ?? requestedArgs,
    name: brandCreation?.agentToolName ?? params.name,
  };
}
