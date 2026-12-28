import type { Row } from '@api/shared/testing/in-memory-tables';
import { PRISMA_MODEL_METADATA } from '@genfeedai/prisma';
import { tenantModelsFromMetadata } from '@libs/prisma/discover-tenant-models';
import { assertTenantScopedQuery } from '@libs/prisma/tenant-guard';

const TENANT_MODELS: ReadonlySet<string> = new Set(
  tenantModelsFromMetadata(PRISMA_MODEL_METADATA).map(({ model }) => model),
);

/**
 * Throws when the tenant guard of the hosted product would refuse the query,
 * named like `post.findFirst`. For the `onQuery` hook of an in-memory client.
 */
export const guardTenant = (statement: string, args: Row): void => {
  const [table, operation] = statement.split('.');
  assertTenantScopedQuery({
    args,
    isCloud: true,
    model: table.charAt(0).toUpperCase() + table.slice(1),
    operation,
    tenantModelNames: TENANT_MODELS,
  });
};
