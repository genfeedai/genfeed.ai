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
 * The parts of a request that name the records it reads or changes, and those
 * that name what it makes something from. Only the latter may name a picture
 * shared by another brand: the file itself stays with its own brand.
 */
function splitRequest({
  body,
  method,
  params,
  query,
}: BrandNamingRequest & { method?: string }): {
  changed: BrandNamingRequest;
  used: BrandNamingRequest;
} {
  switch (method) {
    case 'POST':
      return { changed: {}, used: { body, params, query } };
    // An update names its record in the path, or as `id` or `ids` in the body.
    // The rest of the body is what goes into it.
    case 'PATCH':
    case 'PUT': {
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return { changed: { body, params, query }, used: {} };
      }
      const { id, ids, ...content } = body as Record<string, unknown>;
      return {
        changed: { body: { id, ids }, params, query },
        used: { body: content },
      };
    }
    default:
      return { changed: { body, params, query }, used: {} };
  }
}

/**
 * A brand-restricted key gets 404 for a brand, post, connected account or
 * ingredient outside its list, wherever the request names it (#9130). A member with some brands is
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

    const { changed, used } = splitRequest(request);
    for (const [named, usable] of [
      [changed, undefined],
      [used, sharedReferenceImageWhere(limit)],
    ] as const) {
      const recordIds = collectRequestedRecordIds(named);
      const outside =
        recordIds.length > 0 &&
        (await findRecordOutsideBrands(recordIds, usable));
      if (outside) {
        throw new NotFoundException(outside);
      }
    }
  },
);
