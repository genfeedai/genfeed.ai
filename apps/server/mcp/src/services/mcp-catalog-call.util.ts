import {
  ALL_TOOLS,
  assertInstallableWorkflow,
  getMcpCatalogOperations,
  getRetiredMcpCatalogTool,
  getToolByName,
  isMcpCatalogToolName,
  isToolAllowedInMcpAccessMode,
  type ResolvedMcpCatalogCall,
  resolveMcpCatalogCall,
  unknownWorkflowError,
  unlistedWorkflowKey,
  validateMcpCatalogBindings,
} from '@genfeedai/actions';
import type { McpAccessMode, McpRole } from '@genfeedai/mcp-kit';
import { McpAuthGuard } from '@mcp/guards/mcp-auth.guard';
import type { ClientService } from '@mcp/services/client.service';
import { McpUpstreamError } from '@mcp/tools/mcp-tool-error';

export function resolveAuthorizedMcpCatalogCall(
  name: string,
  args: Record<string, unknown>,
  role: McpRole,
  accessMode: McpAccessMode,
): ResolvedMcpCatalogCall | null {
  const operation =
    getRetiredMcpCatalogTool(name) ??
    getMcpCatalogOperations(name).find(
      (candidate) => candidate.action === args.action,
    );
  if (operation) {
    for (const descriptorName of [
      operation.canonicalName,
      operation.executionName,
    ]) {
      if (!isToolAllowedInMcpAccessMode(accessMode, descriptorName)) {
        throw new Error('Tool unavailable through this connector.');
      }
      const descriptor = getToolByName(descriptorName);
      if (!descriptor?.surfaces.mcp)
        throw new Error(`Unknown tool: ${descriptorName}`);
      McpAuthGuard.checkToolRole(role, descriptor.requiredRole);
    }
  }
  return resolveMcpCatalogCall(
    name,
    args,
    (executionName) =>
      (getToolByName(executionName)?.parameters.required?.length ?? 0) > 0,
  );
}

/**
 * Refuses a workflow the catalog does not have. The API also runs internal
 * system workflows by id, which no tool describes. A key newer than this build
 * is looked up, so a workflow runs as soon as it joins the catalog.
 */
export async function assertCatalogWorkflow(
  client: Pick<ClientService, 'inspectWorkflowTemplate'>,
  executionName: string,
  args: Record<string, unknown>,
): Promise<void> {
  assertInstallableWorkflow(executionName, args);
  const key = unlistedWorkflowKey(executionName, args);
  if (key === undefined) return;
  try {
    await client.inspectWorkflowTemplate(key);
  } catch (error) {
    if (error instanceof McpUpstreamError && error.status === 404)
      throw unknownWorkflowError(key);
    throw error;
  }
}

export function validateMcpCatalogDispatchCoverage(
  classify: (name: string) => string,
  preDispatchNames: ReadonlySet<string>,
): void {
  validateMcpCatalogBindings(ALL_TOOLS, classify);
  const unroutable = ALL_TOOLS.filter((tool) => tool.surfaces.mcp)
    .map((tool) => tool.name)
    .filter((name) => !preDispatchNames.has(name))
    // A merged tool is resolved to the tool each action runs, and
    // `validateMcpCatalogBindings` has already checked every one of those.
    .filter((name) => !isMcpCatalogToolName(name))
    .filter((name) => classify(name) === 'unknown');
  if (unroutable.length > 0) {
    throw new Error(
      `MCP tool registry drift: no executor dispatch for [${unroutable.join(
        ', ',
      )}]. Add a handler + classify() entry, or unset surfaces.mcp.`,
    );
  }
}
