import { parseForEachOptions } from '@api/collections/workflows/system-workflow-for-each.util';
import type { SystemWorkflowGraphDefinition } from '@api/collections/workflows/system-workflow-runner.service';
import { getActionDefinition } from '@genfeedai/actions';
import {
  type ActionContractJsonSchema,
  buildActionExecutionInput,
  compileActionContract,
} from '@genfeedai/workflows/engine';

const RUN = {
  nodeId: 'discover',
  runId: 'run',
  workflowId: 'workflow',
  workflowVersionId: 'version',
};

/**
 * Runs a paged sweep the way its workflow does: the discover action's real
 * contract checks each request and page, the real `workflow.for-each` limits
 * check the items, then the next page runs from its request.
 */
export async function runSweepPages(
  actionId: string,
  discover: (request: unknown) => Promise<unknown>,
  firstRequest: unknown,
): Promise<unknown[][]> {
  const action = getActionDefinition(actionId);
  if (!action) throw new Error(`Unknown action ${actionId}`);
  const contract = compileActionContract(actionId, {
    inputSchema: action.inputSchema as ActionContractJsonSchema,
    outputSchema: action.outputSchema as ActionContractJsonSchema,
  });
  const pages: unknown[][] = [];
  let request: unknown = firstRequest;
  while (request) {
    contract.validateInput(buildActionExecutionInput({}, { request }), RUN);
    const page = await discover(request);
    contract.validateOutput(page, RUN);
    const { continuations, items } = page as {
      continuations?: unknown[];
      items: unknown[];
    };
    parseForEachOptions({ childWorkflowId: 'child', items });
    pages.push(items);
    request = continuations?.[0];
  }
  return pages;
}

/** The nodes a definition's `continuations` output feeds, with their config. */
export function nextPageNodes({ definition }: SystemWorkflowGraphDefinition) {
  return definition.edges
    .filter((edge) => edge.sourceHandle === 'continuations')
    .map(
      (edge) =>
        definition.nodes.find((node) => node.id === edge.target)?.data.config,
    );
}
