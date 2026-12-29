import type { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';

/** The workflow inputs an `execute_workflow` call runs with. */
export function readRunInputValues(
  params: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...((params.inputs as Record<string, unknown> | undefined) ??
      (params.inputValues as Record<string, unknown> | undefined) ??
      (params.variables as Record<string, unknown> | undefined) ??
      {}),
    // How many variations to make; the engine rejects a count the workflow
    // cannot honour, naming the allowed range.
    ...(params.variations === undefined
      ? {}
      : { variations: params.variations }),
  };
}

/** A catalog key names a pinned template, not a saved or system workflow. */
export function isCatalogWorkflowKey(
  workflowKey: string,
  systemWorkflowRunner: Pick<SystemWorkflowRunnerService, 'getWorkflow'>,
): boolean {
  return (
    !systemWorkflowRunner.getWorkflow(workflowKey) &&
    Object.hasOwn(WORKFLOW_TEMPLATES, workflowKey)
  );
}

/** The copy of a catalog workflow an earlier run installed for this brand. */
export function findInstalledCatalogCopy(
  workflowsService: Pick<WorkflowsService, 'findOne'>,
  input: {
    brandId: string | undefined;
    organizationId: string;
    workflowKey: string;
  },
) {
  return workflowsService.findOne({
    isDeleted: false,
    sourceTemplateId: input.workflowKey,
    organizationId: input.organizationId,
    ...(input.brandId ? { brandId: input.brandId } : {}),
  });
}
