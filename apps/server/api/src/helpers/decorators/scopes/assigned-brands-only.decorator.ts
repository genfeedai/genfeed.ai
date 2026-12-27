import type { AssignedBrandsSurface } from '@api/authorization/brand-access/brand-access.service';
import { SetMetadata } from '@nestjs/common';

export const ASSIGNED_BRANDS_ONLY_KEY = 'assignedBrandsOnly';

/**
 * Marks a route or controller whose answers belong to brands. In Cloud, a
 * member who is not an owner or admin is held there to the brands assigned to
 * them, on every query and cached read. See `AssignedBrandsGuard`. Routes that
 * publish or return analytics are the default; `content` only differs for
 * somebody without a brand, see `BrandAccessService.assignedBrandLimit`.
 */
export const AssignedBrandsOnly = (
  surface: AssignedBrandsSurface = 'analytics',
) => SetMetadata(ASSIGNED_BRANDS_ONLY_KEY, surface);
