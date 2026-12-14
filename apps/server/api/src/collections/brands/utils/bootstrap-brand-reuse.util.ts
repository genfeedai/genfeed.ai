import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type { IBrand } from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';

/**
 * The cached bootstrap brands the actor may still be served, in label order.
 * Reads only ids and write stamps over the actor's live brand scope, and
 * returns null when a brand in that scope is missing from the cache or was
 * written since, so the caller reloads the full rows.
 *
 * Cached rows outside the scope are dropped. Embedded credentials are not
 * probed: credential writes invalidate the bootstrap cache themselves.
 */
export const selectCurrentBootstrapBrands = traced(
  'selectCurrentBootstrapBrands',
  async (
    prisma: Pick<PrismaService, 'brand'>,
    organizationId: string,
    cached: readonly IBrand[],
    brandIds?: string[],
  ): Promise<IBrand[] | null> => {
    const rows = await prisma.brand.findMany({
      orderBy: { label: 'asc' },
      select: { id: true, updatedAt: true },
      // One row past the cached count already proves the cache is missing one.
      take: cached.length + 1,
      where: scopedWhere(
        organizationId,
        brandIds === undefined ? {} : { id: { in: brandIds } },
      ),
    });
    const cachedById = new Map(cached.map((brand) => [brand.id, brand]));
    const current: IBrand[] = [];
    for (const row of rows) {
      const brand = cachedById.get(row.id);
      if (
        !brand?.updatedAt ||
        new Date(brand.updatedAt).getTime() !==
          new Date(row.updatedAt).getTime()
      ) {
        return null;
      }
      current.push({ ...brand });
    }
    return current;
  },
);
