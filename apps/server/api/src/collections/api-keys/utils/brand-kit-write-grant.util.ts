import { ActionOrigin, ApiKeyScope } from '@genfeedai/contracts';
import {
  MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY,
  MCP_OAUTH_SESSION_KIND,
} from '@genfeedai/contracts/constants';
import { resolveMcpAccessModeForResource } from '@genfeedai/helpers/integrations/mcp-resource.helper';
import { BadRequestException } from '@nestjs/common';

type BrandKitWriteGrantInput = {
  allowedBrandIds?: string[];
  defaultBrandId?: string | null;
  metadata?: Record<string, unknown>;
  scopes: readonly string[];
};

function isOneBrandGrant({
  allowedBrandIds,
  defaultBrandId,
  metadata,
}: BrandKitWriteGrantInput): boolean {
  return (
    allowedBrandIds?.length === 1 &&
    defaultBrandId === allowedBrandIds[0] &&
    metadata?.[MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY] !== true
  );
}

/** No brand limit: the default brand is only a fallback, not a limit. */
function isAllBrandsGrant({
  allowedBrandIds,
}: BrandKitWriteGrantInput): boolean {
  return (allowedBrandIds ?? []).length === 0;
}

/**
 * Brand Kit write permission is only ever granted to an MCP OAuth session on
 * the standard endpoint, never to a plain key. It covers either one selected
 * brand (a connection that stays in that brand's organization) or every brand
 * (no brand limit, in one organization or in all of them). A key limited to
 * several brands has no grant. Each write still re-checks the target brand's
 * organization membership and role live.
 */
export function assertBrandKitWriteGrant(
  input: BrandKitWriteGrantInput,
  trustedOrigin?: ActionOrigin,
): void {
  if (!input.scopes.includes(ApiKeyScope.BRAND_KIT_WRITE)) {
    return;
  }
  const { metadata } = input;
  if (
    trustedOrigin !== ActionOrigin.MCP ||
    metadata?.kind !== MCP_OAUTH_SESSION_KIND ||
    metadata.mcpAccessMode !== 'standard' ||
    typeof metadata.resource !== 'string' ||
    resolveMcpAccessModeForResource(metadata.resource) !== 'standard' ||
    (!isOneBrandGrant(input) && !isAllBrandsGrant(input))
  ) {
    throw new BadRequestException(
      'Brand Kit write permission requires an OAuth grant for one selected brand or for all brands',
    );
  }
}
