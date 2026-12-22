import { SetMetadata } from '@nestjs/common';

export const ASSIGNED_BRANDS_ONLY_KEY = 'assignedBrandsOnly';

/**
 * Marks a route or controller that publishes or returns analytics. In Cloud, a
 * member who is not an owner or admin is held there to the brands assigned to
 * them, on every query and cached read. See `AssignedBrandsGuard`.
 */
export const AssignedBrandsOnly = () =>
  SetMetadata(ASSIGNED_BRANDS_ONLY_KEY, true);
