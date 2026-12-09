import { readWorkflowOutputIngredientIds } from '@api/collections/turbo-projects/services/turbo-project-workflow-output.util';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { IngredientCategory } from '@genfeedai/contracts';
import { readRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const OUTPUT_CATEGORIES = [
  IngredientCategory.IMAGE,
  IngredientCategory.VIDEO,
  IngredientCategory.MUSIC,
  IngredientCategory.AUDIO,
];

type VariationStatus = 'completed' | 'failed' | 'pending' | 'skipped';

type RunVariation = {
  /** Library asset the variation produced. */
  assetId?: string;
  assetCategory?: string;
  error?: string;
  /** One-based, as the workflow declares it. */
  variationIndex: number;
  status: VariationStatus;
};

type RunVariations = {
  /** Variation branches the workflow declares. */
  available: number;
  runId: string;
  status: string;
  /** Every declared variation in order, the skipped ones included. */
  variations: RunVariation[];
};

/**
 * What each variation branch of a run produced: its status and the Library
 * asset, in the order the workflow declares them. Branches the run did not
 * take are reported as skipped, never as failed.
 */
@Traced()
@Injectable()
export class WorkflowRunVariationsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Null when the run is unknown or its workflow declares no variations. */
  async read(
    organizationId: string,
    runId: string,
  ): Promise<RunVariations | null> {
    const execution = await this.prisma.workflowExecution.findFirst({
      select: { id: true, status: true, workflowVersionId: true },
      where: scopedWhere(organizationId, { id: runId }),
    });
    if (!execution?.workflowVersionId) return null;

    const version = await this.prisma.workflowVersion.findFirst({
      select: { graph: true },
      where: { id: execution.workflowVersionId, organizationId },
    });
    const branches = readVariationBranches(version?.graph);
    if (branches.size === 0) return null;

    // sql-risk-audit: ignore unbounded-read -- Bounded by one execution: a run holds one result per node of its workflow graph.
    const nodeResults = await this.prisma.workflowExecutionNodeResult.findMany({
      orderBy: { completedAt: 'asc' },
      select: { error: true, nodeId: true, output: true, status: true },
      where: { executionId: runId, organizationId },
    });
    const resultByNode = new Map(
      nodeResults.map((result) => [result.nodeId, result]),
    );

    const variations: RunVariation[] = [];
    for (const [variationIndex, nodeIds] of [...branches].sort(
      ([left], [right]) => left - right,
    )) {
      const results = nodeIds.map((id) => resultByNode.get(id));
      const failed = results.find(
        (result) => result?.status.toLowerCase() === 'failed',
      );
      const status = branchStatus(results.map((result) => result?.status));
      const assetIds =
        status === 'completed'
          ? readWorkflowOutputIngredientIds(
              results.map((result) => result?.output),
            )
          : [];
      const asset = await this.findAsset(organizationId, assetIds);
      variations.push({
        ...(asset ? { assetCategory: asset.category, assetId: asset.id } : {}),
        ...(failed?.error ? { error: failed.error } : {}),
        status,
        variationIndex,
      });
    }

    return {
      available: branches.size,
      runId: execution.id,
      status: execution.status,
      variations,
    };
  }

  private async findAsset(organizationId: string, ids: string[]) {
    if (ids.length === 0) return null;
    // sql-risk-audit: ignore unbounded-read -- Bounded by `id in ids`: the ids one variation branch returned.
    const assets = await this.prisma.ingredient.findMany({
      select: { category: true, id: true },
      where: scopedWhere(organizationId, {
        category: { in: OUTPUT_CATEGORIES },
        id: { in: ids },
      }),
    });
    const byId = new Map(assets.map((asset) => [asset.id, asset]));
    for (const id of ids) {
      const asset = byId.get(id);
      if (asset) return asset;
    }
    return null;
  }
}

/** Node ids of each variation rank in a pinned graph. */
function readVariationBranches(graph: unknown): Map<number, string[]> {
  const branches = new Map<number, string[]>();
  const nodes = readRecord(graph).nodes;
  for (const node of Array.isArray(nodes) ? nodes : []) {
    const record = readRecord(node);
    const rank = readRecord(readRecord(record.data).config).variationIndex;
    if (typeof rank !== 'number' || typeof record.id !== 'string') continue;
    branches.set(rank, [...(branches.get(rank) ?? []), record.id]);
  }
  return branches;
}

function branchStatus(statuses: Array<string | undefined>): VariationStatus {
  const lower = statuses.map((status) => status?.toLowerCase());
  if (lower.some((status) => status === 'failed' || status === 'cancelled')) {
    return 'failed';
  }
  if (lower.length > 0 && lower.every((status) => status === 'skipped')) {
    return 'skipped';
  }
  if (lower.every((status) => status === 'completed' || status === 'skipped')) {
    return 'completed';
  }
  return 'pending';
}
