import { RetiredModelException } from '@api/helpers/exceptions/retired-model/retired-model.exception';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ModelLifecycle } from '@genfeedai/contracts';
import { isRetiredGenerationModel } from '@genfeedai/contracts/constants';
import type { ExecutableNode } from '@genfeedai/workflows/engine';
import { traced } from '@libs/tracing/traced';

function readNodeModelKey(node: ExecutableNode): string | null {
  const config = node.config;
  const parameters = config.parameters;
  // Match unwrapExecutableActionNode: runtime fields override saved parameters.
  const source =
    !Object.hasOwn(config, 'model') &&
    typeof parameters === 'object' &&
    parameters !== null &&
    !Array.isArray(parameters)
      ? (parameters as Record<string, unknown>)
      : config;

  return typeof source.model === 'string' && source.model.length > 0
    ? source.model
    : null;
}

/**
 * A key without an owner (`veo-3.1`) names the model row whose key ends in
 * `/veo-3.1` (`google/veo-3.1`). It counts as that row only when every row it
 * could mean is retired, so a short key shared with a live model never stops
 * a run.
 */
function isRetiredKey(
  key: string,
  rows: readonly { key: string; lifecycle: string }[],
): boolean {
  const matches = key.includes('/')
    ? rows.filter((row) => row.key === key)
    : rows.filter((row) => row.key === key || row.key.endsWith(`/${key}`));
  return (
    matches.length > 0 &&
    matches.every((row) => row.lifecycle === ModelLifecycle.RETIRED)
  );
}

/**
 * Stops a workflow run before any node runs when a node names a retired
 * model. A retired model has no successor and is never swapped, so the run
 * fails naming that model until the user picks another one. A legacy model
 * still runs. A key that resolves to no model row is left to the node. A
 * short key is resolved to its model row first, so it cannot slip past the
 * check.
 */
export const assertNoRetiredWorkflowModels = traced(
  'assertNoRetiredWorkflowModels',
  async (
    prisma: PrismaService,
    organizationId: string,
    nodes: readonly ExecutableNode[],
  ): Promise<void> => {
    const keys = [
      ...new Set(
        nodes.flatMap((node) => {
          const key = readNodeModelKey(node);
          return key ? [key] : [];
        }),
      ),
    ].sort();
    if (keys.length === 0) {
      return;
    }

    // sql-risk-audit: ignore unbounded-read -- bounded by the node model keys of one workflow, each matching at most a global and an organization row
    const rows = await prisma.model.findMany({
      orderBy: { key: 'asc' },
      select: { key: true, label: true, lifecycle: true },
      where: {
        isDeleted: false,
        OR: [
          { key: { in: keys } },
          ...keys
            .filter((key) => !key.includes('/'))
            .map((key) => ({ key: { endsWith: `/${key}` } })),
        ],
        AND: [{ OR: [{ organizationId }, { organizationId: null }] }],
      },
    });
    for (const key of keys) {
      if (!isRetiredGenerationModel(key) && !isRetiredKey(key, rows)) {
        continue;
      }
      const row = rows.find(
        (candidate) =>
          candidate.key === key || candidate.key.endsWith(`/${key}`),
      );
      throw new RetiredModelException(row?.key ?? key, row?.label ?? key);
    }
  },
);
