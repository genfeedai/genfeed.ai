import { generationQuoteGroupReceiptSchema } from '@api/helpers/utils/credits/generation-quote-group.schema';
import { generationUsageReceiptSchema } from '@api/helpers/utils/credits/generation-submission-evidence.schema';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { traced } from '@libs/tracing/traced';

/** Funding is bound in PostgreSQL before submission, independently of Redis. */
export const readAcceptedGenerationCredentialMode = traced(
  'readAcceptedGenerationCredentialMode',
  async (
    prisma: PrismaService,
    input: {
      ingredientId: string;
      organizationId: string;
      externalId: string;
      provider: string;
    },
  ): Promise<boolean | undefined> => {
    const ingredient = await prisma.ingredient.findFirst({
      where: {
        id: input.ingredientId,
        organizationId: input.organizationId,
        isDeleted: false,
        metadata: {
          is: {
            externalId: input.externalId,
            externalProvider: input.provider,
          },
        },
      },
      select: { generationBilling: true },
    });
    if (!ingredient) return undefined;
    if (
      generationUsageReceiptSchema.safeParse(ingredient.generationBilling)
        .success
    )
      return true;
    if (
      generationQuoteGroupReceiptSchema.safeParse(ingredient.generationBilling)
        .success
    )
      return false;
    if (ingredient.generationBilling !== null) return undefined;
    const hold = await prisma.creditReservation.findFirst({
      where: {
        organizationId: input.organizationId,
        workloadId: input.ingredientId,
        isDeleted: false,
      },
      select: { id: true },
    });
    if (hold) return false;
    // A workflow run holds the credits of its video steps itself. The
    // continuation sweep reads its Replicate predictions.
    if (input.provider === 'replicate') return undefined;
    const step = await prisma.workflowNodeContinuation.findFirst({
      where: {
        actionId: 'videoGen',
        externalId: input.externalId,
        ingredientId: input.ingredientId,
        organizationId: input.organizationId,
        provider: input.provider,
      },
      select: { isByok: true },
    });
    return step?.isByok;
  },
);
