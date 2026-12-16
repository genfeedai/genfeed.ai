import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { AgentApiKeyContext } from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import {
  type AgentInitiatingPrincipal,
  apiKeyContextFromPrincipal,
} from '@api/services/agent-orchestrator/utils/agent-initiating-principal.util';
import { traced } from '@libs/tracing/traced';

export interface ToolBrandAccessContext {
  apiKeyContext?: AgentApiKeyContext;
  brandId?: string;
  initiatingPrincipal?: AgentInitiatingPrincipal;
  organizationId: string;
  userId: string;
}

export interface ToolBrandAccessResult {
  allowedBrandIds?: string[];
  isApiKey: boolean;
  parameterBrandId?: string;
}

/**
 * Enforces live brand-access and API key checks for a tool invocation before
 * execution. Re-reads the API key from `BrandAccessService` so narrowed or
 * revoked keys take effect immediately, including on tools without an explicit
 * brand parameter.
 */
export const assertToolBrandAccess = traced(
  'assertToolBrandAccess',
  async (
    brandAccessService: BrandAccessService,
    parameters: Record<string, unknown>,
    context: ToolBrandAccessContext,
  ): Promise<ToolBrandAccessResult> => {
    const effectiveApiKeyContext =
      context.apiKeyContext ??
      apiKeyContextFromPrincipal(context.initiatingPrincipal);
    const actor = {
      userId: context.userId,
      organizationId: context.organizationId,
      ...effectiveApiKeyContext,
    };
    const parameterBrandId = readOptionalString(parameters.brandId);
    const parameterBrandIds = Array.isArray(parameters.brandIds)
      ? parameters.brandIds.filter(
          (id): id is string => typeof id === 'string' && id.trim().length > 0,
        )
      : [];
    const targetBrandIds = new Set(
      [
        context.brandId,
        parameterBrandId,
        readOptionalString(parameters.sourceBrandId),
        readOptionalString(parameters.targetBrandId),
        ...parameterBrandIds,
      ].filter((id): id is string => Boolean(id)),
    );
    let allowedBrandIds: string[] | undefined;
    if (actor.isApiKey) {
      const resolved = await brandAccessService.resolve(actor);
      allowedBrandIds = resolved.brandIds;
    }
    for (const brandId of targetBrandIds) {
      await brandAccessService.assert(actor, brandId);
    }
    return {
      allowedBrandIds,
      isApiKey: Boolean(actor.isApiKey),
      parameterBrandId,
    };
  },
);
