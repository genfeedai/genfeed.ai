import type {
  BrandAccessActor,
  BrandAccessService,
} from '@api/authorization/brand-access/brand-access.service';
import {
  getBrandLimit,
  runWithBrandLimit,
} from '@libs/prisma/brand-limit.context';
import { traced } from '@libs/tracing/traced';
import { ForbiddenException } from '@nestjs/common';

/**
 * Loads data whose output reaches one member, such as the brief of a background
 * run, held to that member's brands. `withheld` answers instead when the member
 * sees no brand, not the subject's brand, or has left the organization.
 */
export const runForMemberBrands = traced(
  'runForMemberBrands',
  async <T>(
    brandAccess: BrandAccessService,
    actor: BrandAccessActor,
    subjectBrandId: string | null | undefined,
    work: () => Promise<T>,
    withheld: () => Promise<T>,
  ): Promise<T> => {
    let allowed: string[] | undefined;
    try {
      allowed = await brandAccess.distributionBrandIds(actor);
    } catch (error: unknown) {
      if (error instanceof ForbiddenException) return withheld();
      throw error;
    }
    if (!allowed) return work();
    // A limit already on the request is never widened.
    const bound = getBrandLimit();
    const brandIds = bound
      ? allowed.filter((brandId) => bound.includes(brandId))
      : allowed;
    const seesSubject = subjectBrandId
      ? brandIds.includes(subjectBrandId)
      : brandIds.length > 0;
    return seesSubject ? runWithBrandLimit(brandIds, work) : withheld();
  },
);
