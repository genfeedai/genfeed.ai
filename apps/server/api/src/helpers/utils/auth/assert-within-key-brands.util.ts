import type { RecordOutsideBrands } from '@api/collections/api-keys/utils/find-record-outside-brands.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  type BrandNamingRequest,
  collectRequestedBrandIds,
  collectRequestedRecordIds,
} from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import { traced } from '@libs/tracing/traced';

/** The kind of record among `ids` outside the key's brands, or null. */
type RecordOutsideBrandsLookup = (
  ids: readonly string[],
) => Promise<RecordOutsideBrands | null>;

/**
 * A brand-restricted key gets 404 for a brand, post or ingredient outside its
 * list, wherever the request names it (#9130).
 */
export const assertRequestWithinKeyBrands = traced(
  'assertRequestWithinKeyBrands',
  async (
    request: BrandNamingRequest,
    allowedBrandIds: readonly string[],
    findRecordOutsideBrands: RecordOutsideBrandsLookup,
  ): Promise<void> => {
    if (
      collectRequestedBrandIds(request).some(
        (brandId) => !allowedBrandIds.includes(brandId),
      )
    ) {
      throw new NotFoundException('Brand');
    }

    const recordIds = collectRequestedRecordIds(request);
    if (recordIds.length === 0) {
      return;
    }

    const outside = await findRecordOutsideBrands(recordIds);
    if (outside) {
      throw new NotFoundException(outside);
    }
  },
);
