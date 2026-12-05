import type { Model, Prisma } from '@genfeedai/prisma';

/**
 * First association moves the default and each organization's explicit choice
 * (turned off or turned on) from the variant to the same logical model.
 */
export async function associateProviderVariant(
  tx: Prisma.TransactionClient,
  model: Pick<Model, 'id' | 'key' | 'isDefault'>,
  source: Pick<Model, 'id' | 'key' | 'isProviderVariant' | 'isDefault'>,
): Promise<void> {
  if (model.id === source.id || source.isProviderVariant) return;
  await tx.model.update({
    where: { id: source.id, organizationId: null, isDeleted: false },
    data: {
      isProviderVariant: true,
      ...(source.isDefault ? { isDefault: false } : {}),
    },
  });
  if (source.isDefault && !model.isDefault)
    await tx.model.update({
      where: { id: model.id, organizationId: null, isDeleted: false },
      data: { isDefault: true },
    });
  // tenant-scope-ignore: reference-data/admin association carries each organization's explicit choice on the variant over to the same logical model once; later choices are preserved.
  await tx.$executeRaw`
 UPDATE organization_settings AS s
 SET "disabledModelKeys" = CASE
       WHEN ${source.key} = ANY(s."disabledModelKeys") AND NOT (${model.key} = ANY(s."disabledModelKeys"))
       THEN array_append(s."disabledModelKeys", ${model.key})
       ELSE s."disabledModelKeys" END,
     "enabledModelKeys" = CASE
       WHEN ${source.key} = ANY(s."enabledModelKeys") AND NOT (${model.key} = ANY(s."enabledModelKeys"))
       THEN array_append(s."enabledModelKeys", ${model.key})
       ELSE s."enabledModelKeys" END,
     "updatedAt" = CURRENT_TIMESTAMP
 WHERE (
   (${source.key} = ANY(s."disabledModelKeys") AND NOT (${model.key} = ANY(s."disabledModelKeys")))
   OR (${source.key} = ANY(s."enabledModelKeys") AND NOT (${model.key} = ANY(s."enabledModelKeys")))
 )
 AND EXISTS (SELECT 1 FROM organizations o WHERE o.id = s."organizationId" AND o."isDeleted" = false)`;
}
