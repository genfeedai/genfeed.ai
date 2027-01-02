import { readStoredBrandLimit } from '@api/collections/workflow-executions/services/run-brand-limit.util';
import type { WorkflowVisualNode } from '@api/collections/workflows/schemas/workflow.schema';
import {
  appendWorkflowVersion,
  buildWorkflowVersionDefinition,
  hydrateWorkflowDefinition,
} from '@api/collections/workflows/workflow-version-definition';
import {
  normalizeActionOrigin,
  runWithActionOrigin,
  scopedWhere,
} from '@api/index';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { Prisma } from '@genfeedai/prisma';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { runHandledRawSql } from '@libs/prisma/brand-limit.context';
import { traced } from '@libs/tracing/traced';

/** More than this was never counted, so a live run stops before it writes. */
const MAX_WORKFLOWS = 50;

function renameAudioSetting(node: WorkflowVisualNode): WorkflowVisualNode {
  const config = readRecord(node.data?.config);
  const { generateAudio, ...parameters } = readRecord(config.parameters);
  if (config.actionId !== 'videoGen' || generateAudio === undefined)
    return node;
  return {
    ...node,
    data: {
      ...node.data,
      config: {
        ...config,
        parameters: { generate_audio: generateAudio, ...parameters },
      },
    },
  };
}

/**
 * One-time repair (#15387). The editor used to save a video step's
 * `generate_audio` as `generateAudio`, which every run refuses. Each workflow
 * that still holds it gets a new version with the right name. Its brand limit
 * and the surface it was saved from stay, because both decide what its runs may
 * do. Returns how many workflows hold it; only `isLive` writes.
 */
export const repairWorkflowAudioSetting = traced(
  'repairWorkflowAudioSetting',
  async (prisma: PrismaService, isLive: boolean): Promise<number> => {
    // sql-risk-audit: ignore raw-sql-review -- One-off operator repair: one pass over current versions, capped at one row more than the limit.
    // tenant-scope-ignore: one-off operator repair across organizations; every write below is scoped to the row's own organization
    const affected = await runHandledRawSql('organization-wide', () =>
      prisma.$queryRaw<Array<{ id: string; organizationId: string }>>(
        Prisma.sql`
          SELECT w."id", w."organizationId"
          FROM "workflows" w
          JOIN "workflow_versions" v ON v."id" = w."currentVersionId"
          WHERE w."isDeleted" = false
            AND jsonb_path_exists(
              v."graph",
              '$.nodes[*].data.config ? (@.actionId == "videoGen").parameters.generateAudio'
            )
          ORDER BY w."id"
          LIMIT ${MAX_WORKFLOWS + 1}`,
      ),
    );
    if (!isLive) return affected.length;
    if (affected.length > MAX_WORKFLOWS)
      throw new Error(`More than ${MAX_WORKFLOWS} workflows: nothing written`);

    for (const { id, organizationId } of affected) {
      await prisma.$transaction(async (transaction) => {
        const workflow = await transaction.workflow.findFirstOrThrow({
          include: { currentVersion: true },
          where: scopedWhere(organizationId, { id }),
        });
        const existing = hydrateWorkflowDefinition(workflow);
        const { createdOrigin, graph } = workflow.currentVersion;
        await runWithActionOrigin(
          { origin: normalizeActionOrigin(createdOrigin) },
          () =>
            appendWorkflowVersion(
              transaction,
              existing,
              buildWorkflowVersionDefinition({
                ...existing,
                nodes: existing.nodes.map(renameAudioSetting),
              }),
              {},
              readStoredBrandLimit(graph),
            ),
        );
      });
    }
    return affected.length;
  },
);
