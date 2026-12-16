import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type { GenerationHarnessReceipt } from '@genfeedai/contracts/interfaces';
import { toPrismaJson } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

const MAX_ATTEMPTS = 5;

export type GenerationHarnessJson = Record<string, unknown> &
  Partial<GenerationHarnessReceipt>;

export function readGenerationHarness(
  value: unknown,
): GenerationHarnessJson | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as GenerationHarnessJson)
    : null;
}

/**
 * Changes one output's generation receipt without losing what another process
 * wrote meanwhile: several steps add to the same JSON when a generation
 * settles. The write only lands on the JSON it was computed from; otherwise it
 * is computed again from the newer one.
 *
 * Returns the receipt as written, or null when there is none or `change`
 * declines.
 */
export const updateGenerationHarness = traced(
  'updateGenerationHarness',
  async (
    prisma: Pick<PrismaService, 'ingredient'>,
    organizationId: string,
    ingredientId: string,
    change: (harness: GenerationHarnessJson) => GenerationHarnessJson | null,
  ): Promise<GenerationHarnessJson | null> => {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const row = await prisma.ingredient.findFirst({
        where: scopedWhere(organizationId, { id: ingredientId }),
        select: { generationHarness: true },
      });
      const harness = readGenerationHarness(row?.generationHarness);
      const changed = harness && change(harness);
      if (!changed) return null;
      const { count } = await prisma.ingredient.updateMany({
        data: { generationHarness: toPrismaJson(changed) },
        where: scopedWhere(organizationId, {
          generationHarness: { equals: toPrismaJson(harness) },
          id: ingredientId,
        }),
      });
      if (count > 0) return changed;
    }
    throw new Error('generation_harness_update_contended');
  },
);
