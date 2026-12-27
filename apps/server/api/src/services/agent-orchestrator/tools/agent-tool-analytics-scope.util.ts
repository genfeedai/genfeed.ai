import {
  type BrandAccessService,
  NO_ASSIGNED_BRAND_MESSAGE,
} from '@api/authorization/brand-access/brand-access.service';
import type { ToolBrandAccessContext } from '@api/services/agent-orchestrator/tools/agent-tool-brand-scope.util';
import { apiKeyContextFromPrincipal } from '@api/services/agent-orchestrator/utils/agent-initiating-principal.util';
import type { CuratedActionName } from '@genfeedai/actions';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import {
  type BrandLimit,
  getFullBrandLimit,
  narrowestLimit,
  runWithBrandLimit,
} from '@libs/prisma/brand-limit.context';
import { traced } from '@libs/tracing/traced';
import { ForbiddenException } from '@nestjs/common';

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
 * Tools about the person or the conversation. They answer somebody without a
 * brand too, held to no brand at all.
 */
const ACCOUNT_TOOLS: ReadonlySet<CuratedActionName> = new Set([
  'get_account',
  'get_brands',
  'get_genfeed_tools',
  'request_input',
  'update_task_list',
]);

/**
 * The brands to hold a tool to, undefined for no limit. Somebody with no brand
 * is refused by name, before any other check of the call answers for it.
 */
export const readToolBrandLimit = traced(
  'readToolBrandLimit',
  async (
    brandAccess: BrandAccessService,
    toolName: CuratedActionName,
    context: ToolBrandAccessContext,
  ): Promise<BrandLimit | undefined> => {
    if (BRAND_SETUP_TOOLS.has(toolName)) return undefined;
    const allowed = await brandAccess.memberBrandLimit({
      userId: context.userId,
      organizationId: context.organizationId,
      ...(context.apiKeyContext ??
        apiKeyContextFromPrincipal(context.initiatingPrincipal)),
    });
    if (!allowed) return undefined;
    // A limit already on the request is never widened.
    const limit = narrowestLimit([allowed, getFullBrandLimit()]) ?? allowed;
    if (limit.brandIds.length === 0 && !ACCOUNT_TOOLS.has(toolName)) {
      throw new ForbiddenException(NO_ASSIGNED_BRAND_MESSAGE);
    }
    return limit;
  },
);

/**
 * Runs a tool for the brands of the person it acts for, the same limit
 * `@AssignedBrandsOnly()` puts on an HTTP route: every query is filtered, named
 * brand or not, and caches other people read are left alone. People who see
 * every brand run unchanged.
 */
export const runWithinMemberBrands = traced(
  'runWithinMemberBrands',
  async (
    brandAccess: BrandAccessService,
    toolName: CuratedActionName,
    context: ToolBrandAccessContext,
    work: () => Promise<AgentToolResult>,
  ): Promise<AgentToolResult> => {
    const limit = await readToolBrandLimit(brandAccess, toolName, context);
    return limit
      ? runWithBrandLimit(limit.brandIds, work, limit.sharedCharactersIn)
      : work();
  },
);
