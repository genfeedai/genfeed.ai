import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { traced } from '@libs/tracing/traced';

/** Refuses, at the point of entry, a brand that is not the organization's. */
export const assertOrganizationBrand = traced(
  'assertOrganizationBrand',
  async (
    prisma: Pick<PrismaService, 'brand'>,
    organizationId: string,
    brandId: string,
  ): Promise<void> => {
    const brand = await prisma.brand.findFirst({
      select: { id: true },
      where: scopedWhere(organizationId, { id: brandId }),
    });
    if (!brand) throw new NotFoundException('Brand', brandId);
  },
);
