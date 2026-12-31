import { readWorkflowOutputIngredientIds } from '@api/collections/turbo-projects/services/turbo-project-workflow-output.util';
import { scopedWhere } from '@api/index';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { IngredientCategory } from '@genfeedai/contracts';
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

/** The kinds of media a run's results are shown for. */
export const WORKFLOW_RUN_OUTPUT_CATEGORIES = [
  IngredientCategory.IMAGE,
  IngredientCategory.VIDEO,
  IngredientCategory.MUSIC,
  IngredientCategory.AUDIO,
  IngredientCategory.DOCUMENT,
];

/** The most media one run lists: a batch holds up to 100 items. */
const MAX_RUN_OUTPUTS = 100;

export type WorkflowRunOutput = WorkflowRunOutputIngredient & {
  /** The run made it and someone deleted it since. */
  isDeleted: boolean;
  /** The steps that returned it. Empty for media only linked to the run. */
  nodeIds: string[];
};

/**
 * Every library asset a run made, final output first, with the steps that
 * returned it. Deleted assets are listed as deleted, so the run's page can say
 * what happened to them. Nodes also return the media they were given, so assets
 * older than the run are its inputs, not its outputs.
 */
export const listWorkflowRunOutputIngredients = traced(
  'listWorkflowRunOutputIngredients',
  async (
    prisma: PrismaService,
    organizationId: string,
    execution: { createdAt: Date; id: string },
    categories: IngredientCategory[],
    batchOutputIds: readonly string[] = [],
  ): Promise<WorkflowRunOutput[]> => {
    // sql-risk-audit: ignore unbounded-read -- Bounded by one execution: a run holds one result per node of its workflow graph.
    const nodeResults = await prisma.workflowExecutionNodeResult.findMany({
      orderBy: { completedAt: 'asc' },
      select: { nodeId: true, output: true },
      where: { executionId: execution.id, organizationId },
    });
    const returnedIds = [
      ...batchOutputIds,
      ...readWorkflowOutputIngredientIds(
        nodeResults.map((nodeResult) => nodeResult.output),
      ),
    ];
    const nodeIdsByAsset = new Map<string, string[]>();
    for (const { nodeId, output } of nodeResults) {
      for (const id of readWorkflowOutputIngredientIds([output])) {
        nodeIdsByAsset.set(id, [...(nodeIdsByAsset.get(id) ?? []), nodeId]);
      }
    }
    const findOutputs = (isDeleted: boolean) =>
      prisma.ingredient.findMany({
        orderBy: { createdAt: 'desc' },
        select: { category: true, id: true, isDeleted: true },
        take: MAX_RUN_OUTPUTS,
        where: scopedWhere(organizationId, {
          category: { in: categories },
          createdAt: { gte: execution.createdAt },
          isDeleted,
          OR: [
            { id: { in: returnedIds } },
            { workflowExecutionId: execution.id },
          ],
        }),
      });
    const [kept, deleted] = await Promise.all([
      findOutputs(false),
      findOutputs(true),
    ]);
    const rank = (id: string) => {
      const index = returnedIds.indexOf(id);
      return index === -1 ? returnedIds.length : index;
    };
    return [...kept, ...deleted]
      .map((ingredient) => ({
        category: ingredient.category,
        id: ingredient.id,
        isDeleted: ingredient.isDeleted,
        nodeIds: nodeIdsByAsset.get(ingredient.id) ?? [],
      }))
      .sort((a, b) => rank(a.id) - rank(b.id));
  },
);

/** What a list row needs to know about a run to show what it made. */
type PreviewableRun = {
  createdAt: Date | string;
  id: string;
  nodeResults?: readonly { completedAt?: unknown; output?: unknown }[];
};

function completedTime(value: unknown): number {
  const time =
    value instanceof Date
      ? value.getTime()
      : typeof value === 'string'
        ? Date.parse(value)
        : Number.NaN;
  return Number.isNaN(time) ? 0 : time;
}

/**
 * The asset that stands for each run in a list: its final output, read for the
 * whole page in one query. Runs without a kept asset are absent.
 */
export const findWorkflowRunPreviews = traced(
  'findWorkflowRunPreviews',
  async (
    prisma: PrismaService,
    organizationId: string,
    runs: readonly PreviewableRun[],
    categories: IngredientCategory[],
  ): Promise<Map<string, WorkflowRunOutputIngredient>> => {
    const previews = new Map<string, WorkflowRunOutputIngredient>();
    if (runs.length === 0) return previews;

    const returnedIds = new Map(
      runs.map((run) => [
        run.id,
        readWorkflowOutputIngredientIds(
          [...(run.nodeResults ?? [])]
            .sort(
              (a, b) =>
                completedTime(a.completedAt) - completedTime(b.completedAt),
            )
            .map((nodeResult) => nodeResult.output),
        ),
      ]),
    );
    // sql-risk-audit: ignore unbounded-read -- Bounded by one page of runs and the assets their steps returned.
    const ingredients = await prisma.ingredient.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        category: true,
        createdAt: true,
        id: true,
        workflowExecutionId: true,
      },
      where: scopedWhere(organizationId, {
        category: { in: categories },
        OR: [
          { id: { in: [...returnedIds.values()].flat() } },
          { workflowExecutionId: { in: runs.map((run) => run.id) } },
        ],
      }),
    });
    const byId = new Map(ingredients.map((item) => [item.id, item]));

    for (const run of runs) {
      const startedAt = new Date(run.createdAt).getTime();
      const output =
        (returnedIds.get(run.id) ?? [])
          .flatMap((id) => byId.get(id) ?? [])
          .find((item) => item.createdAt.getTime() >= startedAt) ??
        ingredients.find((item) => item.workflowExecutionId === run.id);
      if (output) {
        previews.set(run.id, { category: output.category, id: output.id });
      }
    }
    return previews;
  },
);

/** A page of runs, each with the asset that stands for it, or null. */
export const withWorkflowRunPreviews = traced(
  'withWorkflowRunPreviews',
  async <TRun extends PreviewableRun, TPage extends { docs: TRun[] }>(
    prisma: PrismaService,
    organizationId: string,
    page: TPage & { docs: TRun[] },
  ) => {
    const previews = await findWorkflowRunPreviews(
      prisma,
      organizationId,
      page.docs,
      WORKFLOW_RUN_OUTPUT_CATEGORIES,
    );
    return {
      ...page,
      docs: page.docs.map((run) => ({
        ...run,
        outputPreview: previews.get(run.id) ?? null,
      })),
    };
  },
);
