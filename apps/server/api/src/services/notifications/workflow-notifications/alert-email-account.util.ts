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

async function canReadBrand(
  prisma: Pick<PrismaService, 'member'>,
  organizationId: string,
  userId: string,
  brandId: string | null,
): Promise<boolean> {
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
  return (
    !!member &&
    (!isHeldToAssignedBrands(member.role.key, member.brands.length) ||
      member.brands.some((brand) => brand.id === brandId))
  );
}

/**
 * The account an alert names, or null once it was deleted or the recipient no
 * longer reaches its brand.
 */
export const readAlertEmailAccount = traced(
  'readAlertEmailAccount',
  async (
    prisma: Pick<PrismaService, 'credential' | 'member'>,
    emailMedia: Pick<EmailMediaUrlService, 'avatarUrl'> | undefined,
    input: {
      credentialId: string;
      organizationId: string;
      userId: string;
    },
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
    if (
      !(await canReadBrand(prisma, organizationId, userId, credential.brandId))
    )
      return null;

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

/** A post stays reachable after a channel is disconnected or reassigned. */
export const readAlertPostPath = traced(
  'readAlertPostPath',
  async (
    prisma: Pick<PrismaService, 'post' | 'member'>,
    input: { postId: string; organizationId: string; userId: string },
  ): Promise<string | undefined> => {
    const { organizationId, postId, userId } = input;
    const post = await prisma.post.findFirst({
      where: scopedWhere(organizationId, { id: postId }),
      select: {
        brand: { select: { id: true, slug: true, isDeleted: true } },
        organization: { select: { slug: true } },
      },
    });
    if (!post?.brand?.slug || post.brand.isDeleted || !post.organization?.slug)
      return;
    if (!(await canReadBrand(prisma, organizationId, userId, post.brand.id)))
      return;
    return createBrandAppRoute(
      post.organization.slug,
      post.brand.slug,
      `${APP_ROUTES.PUBLISHING.POSTS}/${encodeURIComponent(postId)}`,
    );
  },
);
