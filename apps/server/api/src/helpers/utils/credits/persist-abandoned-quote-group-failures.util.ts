import { INGREDIENT_PROCESSING_TIMEOUT_ERROR } from '@api/collections/ingredients/constants/processing-timeout.constants';
import { generationQuoteGroupMetadataSchema } from '@api/helpers/utils/credits/generation-quote-group.schema';
import { persistQuoteGroupFailure } from '@api/helpers/utils/credits/persist-quote-group-failure.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { IngredientStatus } from '@genfeedai/contracts';
import { traced } from '@libs/tracing/traced';

/**
 * Records failure evidence for bound outputs that the processing-timeout cron
 * failed before the provider ever returned an id. With no provider id stored,
 * no callback or poll can attribute a late result to the output, so it can
 * never be delivered or charged and its share of the group hold is safe to
 * give back. An output that does carry a provider id stays funded: the
 * timed-out prediction recovery owns that decision. Returns how many outputs
 * it marked.
 */
export const persistAbandonedQuoteGroupFailures = traced(
  'persistAbandonedQuoteGroupFailures',
  async (
    prisma: PrismaService,
    hold: { metadata: unknown; organizationId: string },
  ): Promise<number> => {
    const metadata = generationQuoteGroupMetadataSchema.safeParse(
      hold.metadata,
    );
    if (!metadata.success) return 0;
    const terminalIds = new Set([
      ...metadata.data.completedArtifacts.map(
        (artifact) => artifact.ingredientId,
      ),
      ...metadata.data.failedOutputIds,
    ]);
    const openIds = metadata.data.boundOutputIds.filter(
      (id) => !terminalIds.has(id),
    );
    if (openIds.length === 0) return 0;
    const abandoned = await prisma.ingredient.findMany({
      select: { id: true, metadata: { select: { externalId: true } } },
      where: {
        generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
        id: { in: openIds },
        isDeleted: false,
        organizationId: hold.organizationId,
        status: IngredientStatus.FAILED,
      },
    });
    let marked = 0;
    for (const output of abandoned) {
      if (output.metadata?.externalId) continue;
      await persistQuoteGroupFailure(prisma, output.id, hold.organizationId);
      marked += 1;
    }
    return marked;
  },
);
