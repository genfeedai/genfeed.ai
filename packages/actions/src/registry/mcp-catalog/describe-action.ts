import {
  appendCreditPricingDescription,
  describeCreditPricing,
} from '@genfeedai/mcp-kit';
import type { McpCatalogActionSpec } from '../../interfaces/mcp-catalog-call.interface';
import type {
  CanonicalToolDefinition,
  ToolParameterSchema,
} from '../../interfaces/tool-definition.interface';
import { withListedCatalogWorkflows } from './catalog-workflows';

/** What a call does to data, from the annotations and policy of the tool it runs. */
function describeEffects(target: CanonicalToolDefinition): string {
  if (target.annotations?.readOnlyHint) return 'Read-only.';
  return [
    target.annotations?.destructiveHint
      ? 'Changes existing data.'
      : 'Adds data.',
    target.annotations?.openWorldHint
      ? 'Reaches services outside Genfeed.'
      : '',
    // A draft post is approval-gated in the app only (see `toMcpTool`).
    target.mutationPolicy === 'approval-required' &&
    target.name !== 'create_post'
      ? "May need the person's approval."
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}

function describeAction(
  operation: McpCatalogActionSpec,
  target: CanonicalToolDefinition,
): string {
  const pricing = target.creditPricing;
  const purpose = appendCreditPricingDescription(
    operation.summary ?? target.mcpDescription ?? target.description,
    pricing,
  );
  const effects = describeEffects(target);
  return [
    purpose,
    purpose.includes(effects) ? '' : effects,
    pricing?.mode === 'fixed' && pricing.amount > 0
      ? describeCreditPricing(pricing)
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * The parameters of a merged tool with a complete definition on every action:
 * each `input` option is titled with its action and says what it does, what it
 * changes and what it costs, next to the fields it takes. The options are in
 * the order of `operations`.
 */
export function describeCatalogActions(
  parameters: ToolParameterSchema,
  operations: readonly McpCatalogActionSpec[],
  targets: readonly CanonicalToolDefinition[],
): ToolParameterSchema {
  const input = parameters.properties.input as {
    anyOf: ToolParameterSchema[];
  };
  return {
    ...parameters,
    properties: {
      ...parameters.properties,
      input: {
        ...input,
        anyOf: input.anyOf.map((schema, index) => ({
          ...withListedCatalogWorkflows(operations[index].executes, schema),
          description: describeAction(operations[index], targets[index]),
          title: operations[index].action,
        })),
      },
    },
  };
}
