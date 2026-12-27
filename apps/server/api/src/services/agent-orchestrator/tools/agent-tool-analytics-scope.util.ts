import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { ToolBrandAccessContext } from '@api/services/agent-orchestrator/tools/agent-tool-brand-scope.util';
import { apiKeyContextFromPrincipal } from '@api/services/agent-orchestrator/utils/agent-initiating-principal.util';
import type { CuratedActionName } from '@genfeedai/actions';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import {
  getBrandLimit,
  runWithBrandLimit,
} from '@libs/prisma/brand-limit.context';
import { traced } from '@libs/tracing/traced';
import { ForbiddenException } from '@nestjs/common';

/**
 * Tools that answer with how the organization's posts and accounts performed,
 * or with the content of its brands.
 */
const ANALYTICS_TOOLS: ReadonlySet<CuratedActionName> = new Set([
  'analyze_performance',
  'build_prep_brief',
  'check_goal_progress',
  'create_ad_remix_workflow',
  'create_goal',
  'generate_ad_pack',
  'get_ad_research_detail',
  'get_ads_research',
  'get_analytics',
  'get_newsletter_results',
  'get_newsletter_subscribers',
  'get_outlier_posts',
  'get_outreach_sequence_analytics',
  'get_stalled_items',
  'get_top_ingredients',
  'get_what_worked',
  'prepare_ad_launch_review',
  'update_goal',
]);

/**
 * Tools that set up the organization's brands. They have to see every brand,
 * for a taken name or an unfinished setup, and return none of its content.
 */
const BRAND_SETUP_TOOLS: ReadonlySet<CuratedActionName> = new Set([
  'check_onboarding_status',
  'create_brand',
  'create_brand_from_url',
  'get_brand_scan_status',
]);

/**
 * Runs a tool for the brands of the person it acts for, the same limit
 * `@AssignedBrandsOnly()` puts on an HTTP route: every query is filtered, named
 * brand or not, and caches other people read are left alone. People who see
 * every brand run unchanged. Somebody with no brand is refused analytics only.
 */
export const runWithinMemberBrands = traced(
  'runWithinMemberBrands',
  async (
    brandAccess: BrandAccessService,
    toolName: CuratedActionName,
    context: ToolBrandAccessContext,
    work: () => Promise<AgentToolResult>,
  ): Promise<AgentToolResult> => {
    if (BRAND_SETUP_TOOLS.has(toolName)) return work();
    const surface = ANALYTICS_TOOLS.has(toolName) ? 'analytics' : 'content';
    const allowed = await brandAccess.assignedBrandIds(
      {
        userId: context.userId,
        organizationId: context.organizationId,
        ...(context.apiKeyContext ??
          apiKeyContextFromPrincipal(context.initiatingPrincipal)),
      },
      surface,
    );
    if (!allowed) return work();
    // A limit already on the request is never widened.
    const bound = getBrandLimit();
    const brandIds = bound
      ? allowed.filter((brandId) => bound.includes(brandId))
      : allowed;
    if (brandIds.length === 0 && surface === 'analytics') {
      throw new ForbiddenException('No brand is assigned to you');
    }
    return runWithBrandLimit(brandIds, work);
  },
);
