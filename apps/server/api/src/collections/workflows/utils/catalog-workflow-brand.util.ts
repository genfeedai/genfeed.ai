import type { CreateWorkflowDto } from '@api/collections/workflows/dto/create-workflow.dto';
import {
  prepareWorkflowTemplateCreation,
  resolveWorkflowBrandId,
  type WorkflowCreateExtras,
} from '@api/collections/workflows/services/workflow-create-payload.util';
import { WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';
import { hasStoredWorkflowGenerationBrandSource } from '@api/collections/workflows/utils/workflow-generation-actor-admission.util';
import { BadRequestException } from '@nestjs/common';

/**
 * A catalog workflow that makes images or video, or that asks for a brand, needs
 * one on every run, so a copy added without a brand would fail each time it
 * starts. Refused before the copy exists, as the marketplace, the schedule and
 * the assistant do.
 */
export function assertCatalogWorkflowHasBrand(
  workflowData: CreateWorkflowDto,
  callerBrandId: string | null | undefined,
): void {
  const template = WORKFLOW_TEMPLATES[workflowData.templateId ?? ''];
  if (!template) return;

  const brandId = resolveWorkflowBrandId(
    (workflowData as WorkflowCreateExtras).brandId,
    callerBrandId || undefined,
  );
  if (brandId) return;
  const { nodes } = prepareWorkflowTemplateCreation(workflowData);
  const isBrandRequired = template.inputVariables?.some(
    ({ key, required }) => key === 'brandId' && required,
  );
  if (
    isBrandRequired ||
    hasStoredWorkflowGenerationBrandSource(brandId, { nodes }) === false
  ) {
    throw new BadRequestException(
      'Choose a brand to add this workflow to. Every run of it needs a brand.',
    );
  }
}
