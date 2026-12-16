import { INGREDIENT_PROCESSING_TIMEOUT_ERROR } from '@api/collections/ingredients/constants/processing-timeout.constants';
import { byokCredentialId } from '@api/services/byok/byok-credential-id.util';
import type { ResolvedByokCredential } from '@api/services/byok/byok-credential-identity.interface';
import { ByokProvider, IngredientStatus } from '@genfeedai/contracts';
import { Prisma } from '@genfeedai/prisma';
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

// 提交和密钥变更都在 Serializable 事务中读取对方写入的记录。
export async function bindFliqVideoCredential(
  tx: Pick<Prisma.TransactionClient, 'organizationSetting' | 'ingredient'>,
  organizationId: string,
  ingredientIds: readonly string[],
  apiKey: string,
) {
  const current = await tx.organizationSetting.findFirst({
    where: { organizationId },
    select: { byokKeys: true },
  });
  const keys = settings.safeParse(current?.byokKeys);
  if (!keys.success || EncryptionUtil.decrypt(keys.data.fliq.apiKey) !== apiKey)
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
}

export async function assertFliqKeyMutable(
  tx: Pick<Prisma.TransactionClient, 'ingredient'>,
  organizationId: string,
) {
  const active = await tx.ingredient.findFirst({
    where: {
      organizationId,
      isDeleted: false,
      generationProvider: { path: ['provider'], equals: 'fliq' },
      OR: [
        { status: IngredientStatus.PROCESSING },
        {
          status: IngredientStatus.FAILED,
          generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
          // Fliq 保留任务七天，超时后仍有机会恢复。
          createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) },
        },
      ],
    },
    select: { id: true },
  });
  if (active)
    throw new ConflictException(
      'Wait for pending Fliq videos to finish before changing the Fliq key.',
    );
}

export function fliqPollingKey(
  binding: unknown,
  credential: ResolvedByokCredential | undefined,
): string | undefined {
  const owner = receipt.safeParse(binding);
  if (owner.success && owner.data.credentialId === credential?.credentialId)
    return credential.apiKey;
  return undefined;
}
