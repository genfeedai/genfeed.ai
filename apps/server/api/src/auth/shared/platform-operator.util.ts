import { isSelfHostedDeployment } from '@genfeedai/config';
import { PlatformRole } from '@genfeedai/contracts';
import { MCP_ADMIN_EMAIL_DOMAIN } from '@genfeedai/contracts/constants';

/**
 * Who may act as a platform operator over MCP. The platform role is the same
 * one the REST admin routes check (`users.platformRole`). On Genfeed Cloud the
 * account also needs a verified staff email; a self-hosted install has no staff
 * domain, so its own superadmin qualifies. Used at consent and again on every
 * operator call, so a demoted or banned account stops at once. Without a
 * `userId` it selects every platform operator (the weekly admin recap).
 */
export function platformOperatorUserWhere(userId?: string) {
  return {
    banned: false,
    ...(isSelfHostedDeployment()
      ? {}
      : {
          email: {
            endsWith: `@${MCP_ADMIN_EMAIL_DOMAIN}`,
            mode: 'insensitive' as const,
          },
          emailVerified: true,
        }),
    ...(userId ? { id: userId } : {}),
    isDeleted: false,
    platformRole: PlatformRole.SUPERADMIN,
  };
}
