import type { ToolAnnotations } from '@genfeedai/mcp-kit';
import {
  appendCreditPricingDescription,
  describeCreditPricing,
  fixedCreditPricing,
} from '@genfeedai/mcp-kit';
import type {
  CanonicalToolDefinition,
  ToolParameterSchema,
} from '../interfaces/tool-definition.interface';
import {
  isMcpBrandRequiredTool,
  isMcpBrandRequiredWhenMultipleTool,
  MCP_BRAND_REQUIRED_NOTE,
  MCP_BRAND_REQUIRED_WHEN_MULTIPLE_NOTE,
  withRequiredMcpBrandId,
} from '../registry/mcp-brand-required';
import { rewriteSchemaDescriptions } from '../registry/mcp-catalog/references';
import {
  isMcpListedToolName,
  rewriteRetiredMcpReferences,
} from '../registry/mcp-catalog-calls';
import { compactMcpInputDocumentation } from '../registry/mcp-input-documentation';
import { withMcpOrganizationArgument } from '../registry/mcp-organization';
import { getMcpToolOutputSchema } from '../registry/mcp-output-schema';
import { withoutYoutubeChoices } from '../registry/mcp-youtube-app-only';
import { deriveMcpToolPresentation } from '../registry/source/tool-annotations';

/**
 * `_meta` key carrying the minimum credit charge for one call of the tool.
 *
 * MCP `tools/list` entries only preserve arbitrary vendor data under `_meta`:
 * the SDK parses `annotations` with a stripping schema, so an unknown key
 * placed there is silently dropped by spec-compliant clients. The key is
 * namespaced per the MCP convention for vendor-specific metadata.
 */
export const MCP_CREDIT_COST_META_KEY = 'genfeed.ai/creditCost';
export const MCP_CREDIT_PRICING_META_KEY = 'genfeed.ai/creditPricing';
export const MCP_MUTATION_POLICY_META_KEY = 'genfeed.ai/mutationPolicy';

/**
 * `_meta` key carrying the tool's toolset name, so a client that fetched an
 * unfiltered `tools/list` (or `find_tools`) can still see which
 * `?toolsets=` selection would have included a given tool.
 */
export const MCP_TOOLSET_META_KEY = 'genfeed.ai/toolset';

/** Shared MCP envelope; each tool keeps its domain payload and additional fields. */
export const MCP_TOOL_OUTPUT_SCHEMA = {
  properties: {
    artifact: { type: 'object' },
    code: { type: 'string' },
    creditsDebited: { type: 'number' },
    data: { description: 'Tool-specific result data.' },
    failure: { type: 'object' },
    genfeedCards: { type: 'object' },
    message: { type: 'string' },
    tool: { type: 'object' },
    tools: { type: 'array' },
  },
  type: 'object',
} as const satisfies ToolParameterSchema;

export interface McpToolOutput {
  name: string;
  title: string;
  description: string;
  inputSchema: ToolParameterSchema;
  outputSchema: ToolParameterSchema;
  annotations: ToolAnnotations;
  requiredRole: 'user' | 'admin' | 'superadmin';
  _meta: Record<string, unknown>;
}

/** The parameter schema without the fields MCP callers cannot use (#7178). */
function withoutHiddenParameters(
  parameters: ToolParameterSchema,
  hidden: readonly string[] | undefined,
): ToolParameterSchema {
  if (!hidden?.length) return parameters;
  const hiddenNames = new Set(hidden);
  return {
    ...parameters,
    properties: Object.fromEntries(
      Object.entries(parameters.properties).filter(
        ([key]) => !hiddenNames.has(key),
      ),
    ),
    ...(parameters.required
      ? {
          required: parameters.required.filter((key) => !hiddenNames.has(key)),
        }
      : {}),
  };
}

/** The tools a connection lists: MCP-surfaced and not an unlisted execution tool. */
export function toMcpTools(tools: CanonicalToolDefinition[]): McpToolOutput[] {
  return tools
    .filter((tool) => tool.surfaces.mcp && isMcpListedToolName(tool.name))
    .map(toMcpTool);
}

/** Projects one tool, listed or not (a merged tool's execution tool is not). */
export function toMcpTool(tool: CanonicalToolDefinition): McpToolOutput {
  const presentation =
    tool.title && tool.annotations
      ? { annotations: tool.annotations, title: tool.title }
      : deriveMcpToolPresentation(tool.name, tool.mutationPolicy);
  const creditPricing =
    tool.creditPricing ?? fixedCreditPricing(tool.creditCost);
  // The shared policy still protects publishing through the in-app tool.
  const mutationPolicy =
    tool.name === 'create_post' ? 'direct' : tool.mutationPolicy;
  const requiresBrand = isMcpBrandRequiredTool(tool.name);
  const brandNote = requiresBrand
    ? MCP_BRAND_REQUIRED_NOTE
    : isMcpBrandRequiredWhenMultipleTool(tool.name)
      ? MCP_BRAND_REQUIRED_WHEN_MULTIPLE_NOTE
      : undefined;
  const projected = withoutHiddenParameters(
    tool.parameters,
    tool.mcpHiddenParameters,
  );
  const parameters = withMcpOrganizationArgument(
    requiresBrand ? withRequiredMcpBrandId(projected) : projected,
  );
  const summary = tool.mcpDescription ?? tool.description;
  const description =
    creditPricing.mode === 'fixed' &&
    creditPricing.amount === 0 &&
    isMcpListedToolName(tool.name)
      ? `${summary} ${describeCreditPricing(creditPricing)}`
      : summary;
  return {
    _meta: {
      [MCP_CREDIT_COST_META_KEY]: tool.creditCost,
      [MCP_CREDIT_PRICING_META_KEY]: creditPricing,
      [MCP_TOOLSET_META_KEY]: tool.toolset,
      ...(mutationPolicy
        ? { [MCP_MUTATION_POLICY_META_KEY]: mutationPolicy }
        : {}),
    },
    annotations: presentation.annotations,
    description: rewriteRetiredMcpReferences(
      appendCreditPricingDescription(
        brandNote ? `${description} ${brandNote}` : description,
        creditPricing,
      ),
    ),
    inputSchema: rewriteSchemaDescriptions(
      compactMcpInputDocumentation(withoutYoutubeChoices(parameters)),
      rewriteRetiredMcpReferences,
    ),
    name: tool.name,
    outputSchema: getMcpToolOutputSchema(tool),
    requiredRole: tool.requiredRole,
    title: presentation.title,
  };
}
