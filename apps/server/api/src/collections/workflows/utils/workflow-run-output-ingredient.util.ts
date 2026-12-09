import { readWorkflowOutputIngredientIds } from '@api/collections/turbo-projects/services/turbo-project-workflow-output.util';
import { scopedWhere } from '@api/index';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { IngredientCategory } from '@genfeedai/contracts';

export type WorkflowRunOutputIngredient = { category: string; id: string };

/**
 * The library asset a workflow run produced: an ingredient id its nodes return
 * (last node first, tenant-validated), else the newest media ingredient linked
 * to the run. Ids win so a node that returns its final output (e.g. a stitched
 * video) is never shadowed by an earlier intermediate clip.
 */
export async function findWorkflowRunOutputIngredient(
  prisma: PrismaService,
  organizationId: string,
  executionId: string,
  categories: IngredientCategory[],
): Promise<WorkflowRunOutputIngredient | null> {
  const nodeResults = await prisma.workflowExecutionNodeResult.findMany({
    orderBy: { completedAt: 'asc' },
    select: { output: true },
    where: { executionId, organizationId },
  });
  const candidateIds = readWorkflowOutputIngredientIds(
    nodeResults.map((nodeResult) => nodeResult.output),
  );
  if (candidateIds.length > 0) {
    const candidates = await prisma.ingredient.findMany({
      select: { category: true, id: true },
      where: scopedWhere(organizationId, {
        category: { in: categories },
        id: { in: candidateIds },
      }),
    });
    const candidatesById = new Map(
      candidates.map((candidate) => [candidate.id, candidate]),
    );
    for (const id of candidateIds) {
      const candidate = candidatesById.get(id);
      if (candidate) {
        return candidate;
      }
    }
  }

  return prisma.ingredient.findFirst({
    orderBy: { createdAt: 'desc' },
    select: { category: true, id: true },
    where: scopedWhere(organizationId, {
      category: { in: categories },
      workflowExecutionId: executionId,
    }),
  });
}
