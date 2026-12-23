import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { AgentApiKeyContext } from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import {
  type AgentInitiatingPrincipal,
  apiKeyContextFromPrincipal,
} from '@api/services/agent-orchestrator/utils/agent-initiating-principal.util';
import {
  type CuratedActionName,
  getMediaTransformOperation,
  getVisualMediaGenerationType,
  isFreeMediaTransformOperation,
} from '@genfeedai/actions';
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

const BRANDLESS_AGENT_TOOLS = new Set<CuratedActionName>([
  'get_generation_options',
  'set_generation_settings',
  'analyze_performance',
  'check_goal_progress',
  'check_onboarding_status',
  'connect_social_account',
  'create_brand',
  'create_brand_from_url',
  'get_brand_scan_status',
  'get_ad_research_detail',
  'get_analytics',
  'get_approval_summary',
  'get_stalled_items',
  'get_connection_status',
  'get_account',
  'get_dashboard_layout',
  'get_top_ingredients',
  'get_news',
  'get_trends',
  'get_what_worked',
  'get_workflow_inputs',
  'get_workflow_run',
  'inspect_workflow',
  'get_ads_research',
  'get_agent_conversations',
  'get_brands',
  'get_posts',
  'get_assets',
  'get_genfeed_tools',
  'get_outlier_posts',
  'request_media_upload',
  'complete_media_upload',
  'get_review_queue',
  'get_system_workflow_catalog',
  'get_workflow_runs',
  'get_workflows',
  'render_dashboard',
  'request_input',
  'present_work_object',
  'propose_brief',
  'show_versions',
  'update_task_list',
  'ingest_source_media',
  'initiate_oauth_connect',
  'resolve_handle',
  'suggest_next_steps',
  'transfer_agent_conversation',
]);

/**
 * Whether a call needs an explicit thread brand. Image and video generation
 * resolve a brand themselves; voice and music need one. Merging clips is
 * brand-agnostic: the clips are scoped by organization. A digital twin lives
 * in the organization's own HeyGen account, not in a brand.
 */
export function isBrandRequiredTool(
  toolName: CuratedActionName,
  parameters: Record<string, unknown>,
): boolean {
  return (
    !BRANDLESS_AGENT_TOOLS.has(toolName) &&
    !getVisualMediaGenerationType(toolName, parameters) &&
    !isFreeMediaTransformOperation(
      getMediaTransformOperation(toolName, parameters),
    )
  );
}
