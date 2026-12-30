import { parseForEachOptions } from '@api/collections/workflows/system-workflow-for-each.util';
import type { SystemWorkflowGraphDefinition } from '@api/collections/workflows/system-workflow-runner.service';

/**
 * Runs a paged sweep the way its workflow does: every page goes through the
 * real `workflow.for-each` limits, then the next page runs from its request.
 */
export async function runSweepPages(
  discover: (request: unknown) => Promise<unknown>,
  firstRequest: unknown,
): Promise<unknown[][]> {
  const pages: unknown[][] = [];
  let request: unknown = firstRequest;
  while (request) {
    const { continuations, items } = (await discover(request)) as {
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
