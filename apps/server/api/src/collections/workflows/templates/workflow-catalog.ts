import type { WorkflowTemplate } from '@api/collections/workflows/templates/workflow-templates';
import { KNOWN_ACTION_IDS } from '@genfeedai/actions';
import {
  isOfferedCatalogWorkflow,
  type WorkflowCatalogWorkflow,
  workflowCatalogProblems,
} from '@genfeedai/contracts/constants/workflow-catalog.constant';
import { WORKFLOW_CATALOG_DATA } from '@genfeedai/contracts/constants/workflow-catalog.generated';
import { Logger } from '@nestjs/common';

/** Why a pinned catalog workflow is refused. An empty list means the app can run it. */
export function catalogWorkflowProblems(workflow: unknown): string[] {
  return workflowCatalogProblems(workflow, {
    knownActionIds: KNOWN_ACTION_IDS,
  });
}

/** A catalog workflow in the shape the template list, the seeder and the editor read. */
function catalogWorkflowToTemplate(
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
 * left out whole and logged; the other workflows still load. A withheld one is
 * left out too.
 */
export function loadCatalogWorkflowTemplates(
  data: readonly WorkflowCatalogWorkflow[] = WORKFLOW_CATALOG_DATA,
  logger: Pick<Logger, 'warn'> = new Logger('WorkflowCatalog'),
): Record<string, WorkflowTemplate> {
  const templates: Record<string, WorkflowTemplate> = {};
  for (const workflow of data) {
    if (workflow && !isOfferedCatalogWorkflow(workflow.key)) continue;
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
