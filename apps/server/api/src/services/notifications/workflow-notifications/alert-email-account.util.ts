import { isHeldToAssignedBrands } from '@api/authorization/brand-access/held-to-assigned-brands.util';
import type { EmailMediaUrlService } from '@api/services/email-media/email-media-url.service';
import type { AlertEmailAccount } from '@api/services/notifications/workflow-notifications/workflow-notification.constants';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { fromPrismaCredentialPlatform } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createBrandAppRoute,
  SETTINGS_MODAL_PARAM,
  withModalParam,
} from '@genfeedai/contracts/constants';
import { formatAccountHandle } from '@helpers/publisher/connected-account.helper';
import { traced } from '@libs/tracing/traced';

/**
 * The account an alert names, or null once it was deleted or the recipient no
 * longer reaches its brand.
 */
export const readAlertEmailAccount = traced(
  'readAlertEmailAccount',
  async (
    prisma: Pick<PrismaService, 'credential' | 'member'>,
    emailMedia: Pick<EmailMediaUrlService, 'avatarUrl'> | undefined,
    input: { credentialId: string; organizationId: string; userId: string },
  ): Promise<AlertEmailAccount | null> => {
    const { credentialId, organizationId, userId } = input;
    const credential = await prisma.credential.findFirst({
      select: {
        brand: { select: { slug: true } },
        brandId: true,
        externalAvatar: true,
        externalHandle: true,
        externalName: true,
        id: true,
        label: true,
        organization: { select: { slug: true } },
        platform: true,
      },
      where: scopedWhere(organizationId, { id: credentialId }),
    });
    if (!credential) return null;
    const member = await prisma.member.findFirst({
      select: {
        brands: {
          select: { id: true },
          where: { isDeleted: false, organizationId },
        },
        role: { select: { key: true } },
      },
      where: scopedWhere(organizationId, { isActive: true, userId }),
    });
    const isBrandReachable =
      member &&
      (!isHeldToAssignedBrands(member.role.key, member.brands.length) ||
        member.brands.some((brand) => brand.id === credential.brandId));
    if (!isBrandReachable) return null;

    const { brand, organization } = credential;
    return {
      avatarUrl: emailMedia?.avatarUrl(credential, organizationId) ?? null,
      handle: formatAccountHandle(credential.externalHandle),
      name: credential.label || credential.externalName || null,
      platform:
        fromPrismaCredentialPlatform(credential.platform) ??
        credential.platform,
      reconnectPath:
        organization?.slug && brand?.slug
          ? createBrandAppRoute(
              organization.slug,
              brand.slug,
              withModalParam(
                APP_ROUTES.PUBLISHING.OVERVIEW,
                SETTINGS_MODAL_PARAM,
                'brand/accounts',
              ),
            )
          : null,
    };
  },
);
