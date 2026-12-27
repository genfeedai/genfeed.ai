import type { RecordOutsideBrands } from '@api/collections/api-keys/utils/find-record-outside-brands.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  type BrandNamingRequest,
  collectRequestedBrandIds,
  collectRequestedRecordIds,
} from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import type { BrandLimit } from '@libs/prisma/brand-limit.context';
import { sharedReferenceImageWhere } from '@libs/prisma/brand-limit.shared';
import { traced } from '@libs/tracing/traced';

/**
 * The kind of record among `ids` outside the key's brands, or null. `usable`
 * describes files of other brands the request may name all the same.
 */
type RecordOutsideBrandsLookup = (
  ids: readonly string[],
  usable: Record<string, unknown> | undefined,
) => Promise<RecordOutsideBrands | null>;

/**
 * A brand-restricted key gets 404 for a brand, post or ingredient outside its
 * list, wherever the request names it (#9130). A member with some brands is
 * held the same way.
 */
export const assertRequestWithinKeyBrands = traced(
  'assertRequestWithinKeyBrands',
  async (
    request: BrandNamingRequest & { method?: string },
    limit: BrandLimit,
    findRecordOutsideBrands: RecordOutsideBrandsLookup,
  ): Promise<void> => {
    if (
      collectRequestedBrandIds(request).some(
        (brandId) => !limit.brandIds.includes(brandId),
      )
    ) {
      throw new NotFoundException('Brand');
    }

    const recordIds = collectRequestedRecordIds(request);
    if (recordIds.length === 0) {
      return;
    }

    // Only a POST makes something from a picture it names. Every other request
    // reads or changes the file itself, which stays with its own brand.
    const usable =
      request.method === 'POST' ? sharedReferenceImageWhere(limit) : undefined;
    const outside = await findRecordOutsideBrands(recordIds, usable);
    if (outside) {
      throw new NotFoundException(outside);
    }
  },
);
