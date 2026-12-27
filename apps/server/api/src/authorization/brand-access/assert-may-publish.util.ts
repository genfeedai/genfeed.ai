import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { toWorkflowSchedulePrincipal } from '@api/collections/workflows/utils/workflow-schedule-actor.util';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { traced } from '@libs/tracing/traced';
import type { Request } from 'express';

/**
 * For a content route whose body can also publish or schedule: refuses that one
 * change to somebody publish routes refuse, and leaves drafting alone.
 */
export const assertMayPublish = traced(
  'assertMayPublish',
  async (
    brandAccess: BrandAccessService,
    user: AuthenticatedUser,
    request: Request,
  ): Promise<void> => {
    if (getIsSuperAdmin(user, request)) {
      return;
    }
    await brandAccess.assignedBrandLimit(
      toWorkflowSchedulePrincipal(user),
      'analytics',
    );
  },
);
