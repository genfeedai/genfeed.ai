import { SetMetadata } from '@nestjs/common';

/** What a route returns: how a brand performed or gets published, or content. */
export type AssignedBrandsSurface = 'analytics' | 'content';

export const ASSIGNED_BRANDS_ONLY_KEY = 'assignedBrandsOnly';

/**
 * Marks a route or controller whose answers belong to brands. In Cloud, a
 * member who is not an owner or admin is held there to the brands assigned to
 * them, on every query and cached read, and refused without one. See
 * `AssignedBrandsGuard`. The surface only names what the route returns.
 */
export const AssignedBrandsOnly = (
  surface: AssignedBrandsSurface = 'analytics',
) => SetMetadata(ASSIGNED_BRANDS_ONLY_KEY, surface);
