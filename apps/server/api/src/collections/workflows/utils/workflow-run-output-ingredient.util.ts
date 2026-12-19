import { readWorkflowOutputIngredientIds } from '@api/collections/turbo-projects/services/turbo-project-workflow-output.util';
import { scopedWhere } from '@api/index';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { IngredientCategory } from '@genfeedai/contracts';
import { traced } from '@libs/tracing/traced';

export type WorkflowRunOutputIngredient = { category: string; id: string };

/**
 * The library asset a workflow run produced: an ingredient id its nodes return
 * (last node first, tenant-validated), else the newest media ingredient linked
 * to the run. Ids win so a node that returns its final output (e.g. a stitched
 * video) is never shadowed by an earlier intermediate clip.
 */
export const findWorkflowRunOutputIngredient = traced(
  'findWorkflowRunOutputIngredient',
  async (
    prisma: PrismaService,
    organizationId: string,
    executionId: string,
    categories: IngredientCategory[],
  ): Promise<WorkflowRunOutputIngredient | null> => {
    // sql-risk-audit: ignore unbounded-read -- Bounded by one execution: a run holds one result per node of its workflow graph.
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
  },
);

/** The most media one run lists: a batch holds up to 100 items. */
const MAX_RUN_OUTPUTS = 100;

/**
 * Every library asset a run made, final output first. Nodes also return the
 * media they were given, so assets older than the run are its inputs, not its
 * outputs.
 */
export const listWorkflowRunOutputIngredients = traced(
  'listWorkflowRunOutputIngredients',
  async (
    prisma: PrismaService,
    organizationId: string,
    execution: { createdAt: Date; id: string },
    categories: IngredientCategory[],
    batchOutputIds: readonly string[] = [],
  ): Promise<WorkflowRunOutputIngredient[]> => {
    // sql-risk-audit: ignore unbounded-read -- Bounded by one execution: a run holds one result per node of its workflow graph.
    const nodeResults = await prisma.workflowExecutionNodeResult.findMany({
      orderBy: { completedAt: 'asc' },
      select: { output: true },
      where: { executionId: execution.id, organizationId },
    });
    const returnedIds = [
      ...batchOutputIds,
      ...readWorkflowOutputIngredientIds(
        nodeResults.map((nodeResult) => nodeResult.output),
      ),
    ];
    const ingredients = await prisma.ingredient.findMany({
      orderBy: { createdAt: 'desc' },
      select: { category: true, id: true },
      take: MAX_RUN_OUTPUTS,
      where: scopedWhere(organizationId, {
        category: { in: categories },
        createdAt: { gte: execution.createdAt },
        OR: [
          { id: { in: returnedIds } },
          { workflowExecutionId: execution.id },
        ],
      }),
    });
    const rank = (id: string) => {
      const index = returnedIds.indexOf(id);
      return index === -1 ? returnedIds.length : index;
    };
    return ingredients.sort((a, b) => rank(a.id) - rank(b.id));
  },
);
