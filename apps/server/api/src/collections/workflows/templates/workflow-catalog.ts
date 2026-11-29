import { WORKFLOW_CATALOG_DATA } from '@api/collections/workflows/templates/workflow-catalog.generated';
import type { WorkflowTemplate } from '@api/collections/workflows/templates/workflow-templates';
import { getActionDefinition } from '@genfeedai/actions';
import {
  type WorkflowCatalogWorkflow,
  workflowCatalogProblems,
} from '@genfeedai/contracts/constants/workflow-catalog.constant';
import { Logger } from '@nestjs/common';

/** The id of every action the running app can execute. */
function isKnownAction(actionId: string): boolean {
  return getActionDefinition(actionId) !== undefined;
}

/** Why a pinned catalog workflow is refused. An empty list means the app can run it. */
export function catalogWorkflowProblems(workflow: unknown): string[] {
  const problems = workflowCatalogProblems(workflow);
  if (problems.length > 0) return problems;
  return (workflow as WorkflowCatalogWorkflow).nodes.flatMap((node) => {
    const actionId = node.data.config.actionId;
    return node.type === 'genfeedAction' &&
      typeof actionId === 'string' &&
      !isKnownAction(actionId)
      ? [`node "${node.id}" names the unknown action "${actionId}"`]
      : [];
  });
}

/** A catalog workflow in the shape the template list, the seeder and the editor read. */
export function catalogWorkflowToTemplate(
  workflow: WorkflowCatalogWorkflow,
): WorkflowTemplate {
  const { key, label, ...rest } = workflow;
  return {
    ...rest,
    id: key,
    name: label,
  } as WorkflowTemplate;
}

/**
 * The default workflows, keyed by id, from the pinned catalog. A workflow that
 * names a node type, an input type or an action this build does not know is
 * left out whole and logged; the other workflows still load.
 */
export function loadCatalogWorkflowTemplates(
  data: readonly WorkflowCatalogWorkflow[] = WORKFLOW_CATALOG_DATA,
  logger: Pick<Logger, 'warn'> = new Logger('WorkflowCatalog'),
): Record<string, WorkflowTemplate> {
  const templates: Record<string, WorkflowTemplate> = {};
  for (const workflow of data) {
    const problems = catalogWorkflowProblems(workflow);
    if (problems.length > 0) {
      logger.warn(
        `Refused catalog workflow "${workflow?.key}": ${problems.join('; ')}`,
      );
      continue;
    }
    templates[workflow.key] = catalogWorkflowToTemplate(workflow);
  }
  return templates;
}
