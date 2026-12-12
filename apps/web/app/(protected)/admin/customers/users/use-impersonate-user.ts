'use client';

import { authClient } from '@genfeedai/auth-client';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { IUser } from '@genfeedai/contracts/interfaces';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useTranslations } from 'next-intl';

/** Mirrors the code the API answers when the user's workspace is unclaimed. */
const WORKSPACE_INVITATION_PENDING_CODE = 'WORKSPACE_INVITATION_PENDING';

class ImpersonationError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ImpersonationError';
  }
}

export function useImpersonateUser(): (user: IUser) => Promise<void> {
  const translate = useTranslations('pages.adminUsers');

  return async (user: IUser) => {
    try {
      const { error } = await authClient.admin.impersonateUser({
        userId: user.id,
      });
      if (error) {
        throw new ImpersonationError(
          error.message ?? 'Impersonation request failed',
          error.code,
        );
      }
      // Full navigation (not router.push) so every cached query, token, and
      // org-scoped store rebuilds from the impersonated session.
      window.location.assign(APP_ROUTES.ROOT);
    } catch (error) {
      if (
        error instanceof ImpersonationError &&
        error.code === WORKSPACE_INVITATION_PENDING_CODE
      ) {
        logger.error('Failed to impersonate user', {
          error,
          reportToSentry: false,
        });
        NotificationsService.getInstance().error(error.message);
        return;
      }

      logger.error('Failed to impersonate user', error);
      NotificationsService.getInstance().error(translate('impersonateFailed'));
    }
  };
}
