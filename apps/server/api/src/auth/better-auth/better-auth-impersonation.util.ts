import { traced } from '@libs/tracing/traced';
import { APIError } from 'better-auth';
import {
  type createAuthMiddleware,
  getAuthoritativeSessionFromCtx,
} from 'better-auth/api';
import type { ICreateBetterAuthOptions } from './better-auth.types';
import { isPlatformSuperAdmin } from './better-auth-access.util';

export const UNCLAIMED_WORKSPACE_IMPERSONATION_MESSAGE =
  'This user has not accepted their prepared workspace invitation yet, so there is no workspace to view as them.';

/**
 * Refuse to impersonate a user whose prepared workspace is still unclaimed.
 *
 * Such a user has no membership by design (`UserSetupService` refuses to
 * provision a fallback workspace until the invitation is accepted), so the
 * impersonated session resolves no account identity and every API call answers
 * 401 behind a blank page. Failing the impersonation request says why instead.
 */
export const assertImpersonationTargetHasWorkspace = traced(
  'assertImpersonationTargetHasWorkspace',
  async (
    prisma: ICreateBetterAuthOptions['prisma'],
    userId: string | undefined,
  ): Promise<void> => {
    if (!userId) {
      return;
    }

    const activeWorkspace = await prisma.organization.findFirst({
      select: { id: true },
      where: {
        isDeleted: false,
        members: {
          some: { isActive: true, isDeleted: false, userId },
        },
      },
    });
    if (activeWorkspace) {
      return;
    }

    const pendingHandoff = await prisma.organization.findFirst({
      select: { id: true },
      where: {
        isDeleted: false,
        isProactiveOnboarding: true,
        userId,
        warmupAccounts: {
          some: {
            customerUserId: userId,
            isDeleted: false,
            status: { not: 'CLAIMED' },
          },
        },
      },
    });
    if (pendingHandoff) {
      throw APIError.from('BAD_REQUEST', {
        code: 'WORKSPACE_INVITATION_PENDING',
        message: UNCLAIMED_WORKSPACE_IMPERSONATION_MESSAGE,
      });
    }
  },
);

export const isSuperAdminCaller = traced(
  'isSuperAdminCaller',
  async (
    ctx: Parameters<Parameters<typeof createAuthMiddleware>[0]>[0],
  ): Promise<boolean> => {
    const session = await getAuthoritativeSessionFromCtx(ctx);
    const user = session?.user as
      | { platformRole?: unknown; role?: unknown }
      | undefined;
    return isPlatformSuperAdmin(user?.platformRole ?? user?.role);
  },
);
