import { RetiredModelException } from '@api/helpers/exceptions/retired-model/retired-model.exception';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ModelLifecycle } from '@genfeedai/contracts';
import type { ExecutableNode } from '@genfeedai/workflows/engine';
import { traced } from '@libs/tracing/traced';

function readNodeModelKey(node: ExecutableNode): string | null {
  const config = node.config as Record<string, unknown>;
  const parameters = config.parameters;
  const source =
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
 * Stops a workflow run before any node runs when a node names a retired
 * model. A retired model has no successor and is never swapped, so the run
 * fails naming that model until the user picks another one. A legacy model
 * still runs. A key that resolves to no model row is left to the node.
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
    ];
    if (keys.length === 0) {
      return;
    }

    const retired = await prisma.model.findMany({
      orderBy: { key: 'asc' },
      select: { key: true, label: true },
      take: 1,
      where: {
        isDeleted: false,
        key: { in: keys },
        lifecycle: ModelLifecycle.RETIRED,
        OR: [{ organizationId }, { organizationId: null }],
      },
    });
    const [first] = retired;
    if (first) {
      throw new RetiredModelException(first.key, first.label);
    }
  },
);
