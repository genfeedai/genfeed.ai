import { byokCredentialId } from '@api/services/byok/byok-credential-id.util';
import type { ResolvedByokCredential } from '@api/services/byok/byok-credential-identity.interface';
import { ByokProvider, IngredientStatus } from '@genfeedai/contracts';
import { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { ConflictException } from '@nestjs/common';
import { z } from 'zod';

const settings = z.object({
  fliq: z.object({
    apiKey: z.string().min(1),
    apiSecret: z.string().optional(),
    isEnabled: z.literal(true),
  }),
});
const receipt = z.object({
  provider: z.literal('fliq'),
  credentialId: z.string().min(1),
});

/** Records which stored key pays for these videos, right before submission. */
export const bindFliqVideoCredential = traced(
  'bindFliqVideoCredential',
  async (
    tx: Pick<Prisma.TransactionClient, 'organizationSetting' | 'ingredient'>,
    organizationId: string,
    ingredientIds: readonly string[],
    apiKey: string,
  ): Promise<void> => {
    const current = await tx.organizationSetting.findFirst({
      where: { organizationId },
      select: { byokKeys: true },
    });
    const keys = settings.safeParse(current?.byokKeys);
    if (
      !keys.success ||
      EncryptionUtil.decrypt(keys.data.fliq.apiKey) !== apiKey
    )
      throw new ConflictException('Fliq key changed. Request a fresh quote.');
    const credentialId = byokCredentialId(
      organizationId,
      ByokProvider.FLIQ,
      keys.data.fliq,
    );
    const result = await tx.ingredient.updateMany({
      where: {
        id: { in: [...ingredientIds] },
        organizationId,
        isDeleted: false,
        status: IngredientStatus.PROCESSING,
        generationProvider: { equals: Prisma.DbNull },
      },
      data: { generationProvider: { provider: 'fliq', credentialId } },
    });
    if (!result.count || result.count !== ingredientIds.length)
      throw new ConflictException('Could not bind the Fliq video credential.');
  },
);

export function fliqPollingKey(
  binding: unknown,
  credential: ResolvedByokCredential | undefined,
): string | undefined {
  const owner = receipt.safeParse(binding);
  if (owner.success && owner.data.credentialId === credential?.credentialId)
    return credential.apiKey;
  return undefined;
}
