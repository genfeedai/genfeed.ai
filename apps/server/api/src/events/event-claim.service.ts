import { BetterAuthService } from '@api/auth/better-auth/better-auth.service';
import { UserSetupService } from '@api/collections/users/services/user-setup.service';
import { maskEventEmail } from '@api/events/event-email.util';
import { EventOrdersService } from '@api/events/event-orders.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  MetadataExtension,
} from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';

const DEFAULT_APP_URL = 'https://app.genfeed.ai';
const TRAILING_SLASHES = /\/+$/;
const CLAIM_COOLDOWN_MS = 2 * 60_000;
/** A claim request stays good for a week: the buyer may click the link later. */
const CLAIM_WINDOW_MS = 7 * 24 * 60 * 60_000;
const MAX_ORDERS_PER_SESSION = 5;

function extensionOf(storageKey: string): MetadataExtension {
  const extension = storageKey.split('.').pop()?.toLowerCase();
  if (extension === 'png') {
    return MetadataExtension.PNG;
  }
  if (extension === 'webp') {
    return MetadataExtension.WEBP;
  }
  return MetadataExtension.JPEG;
}

/**
 * "Open in Genfeed": the buyer asks for a sign-in link, it goes to the
 * address they paid with, and the session that follows imports the order's
 * photos into the account's Library. The route returns nothing that could
 * sign anyone in, so holding the photo link never gives access to an account.
 */
@Traced()
@Injectable()
export class EventClaimService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: EventOrdersService,
    private readonly betterAuth: BetterAuthService,
    private readonly userSetup: UserSetupService,
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
  ) {}

  async requestClaim(token: string): Promise<{ emailMasked: string }> {
    const order = await this.orders.findByToken(token);
    const emailMasked = maskEventEmail(order.email);
    if (order.status !== 'ready' || order.claimedUserId) {
      return { emailMasked };
    }
    if (!this.betterAuth.isEnabled) {
      throw new ServiceUnavailableException(
        'Sign-in is not available on this server.',
      );
    }

    const now = Date.now();
    const recent =
      order.claimRequestedAt &&
      now - order.claimRequestedAt.getTime() < CLAIM_COOLDOWN_MS;
    if (recent) {
      return { emailMasked };
    }

    // tenant-scope-ignore: event orders belong to no organization; the order is addressed by its own id.
    await this.prisma.eventOrder.update({
      data: { claimRequestedAt: new Date(now) },
      where: { id: order.id },
    });
    const appUrl = (
      this.configService.get('GENFEEDAI_APP_URL')?.trim() || DEFAULT_APP_URL
    ).replace(TRAILING_SLASHES, '');
    const params = new URLSearchParams({
      ref: `event-${order.slug}`,
      utm_campaign: order.slug,
      utm_medium: 'claim',
      utm_source: `event-${order.slug}`,
    });
    await this.betterAuth.requestMagicLink({
      callbackURL: `${appUrl}/?${params.toString()}`,
      email: order.email,
    });
    return { emailMasked };
  }

  /**
   * Called when a session is created for a user with a verified address:
   * orders paid with that address whose buyer asked to open them in Genfeed
   * move into the account's Library. Each order imports once.
   */
  async importForUser(userId: string): Promise<void> {
    // tenant-scope-ignore: users belong to no organization; the user is addressed by id.
    const user = await this.prisma.user.findUnique({
      select: { email: true, emailVerified: true },
      where: { id: userId },
    });
    if (!user?.email || !user.emailVerified) {
      return;
    }

    // tenant-scope-ignore: event orders belong to no organization; they are found by the verified buyer address.
    const orders = await this.prisma.eventOrder.findMany({
      select: {
        id: true,
        images: {
          select: {
            height: true,
            lookKey: true,
            position: true,
            storageKey: true,
            width: true,
          },
          where: { status: 'ready' },
        },
        slug: true,
      },
      take: MAX_ORDERS_PER_SESSION,
      where: {
        claimRequestedAt: { gt: new Date(Date.now() - CLAIM_WINDOW_MS) },
        claimedUserId: null,
        email: { equals: user.email, mode: 'insensitive' },
        isDeleted: false,
        status: 'ready',
      },
    });
    if (orders.length === 0) {
      return;
    }

    const { brand, organization } =
      await this.userSetup.initializeUserResources(userId, undefined, {
        email: user.email,
      });
    for (const order of orders) {
      await this.importOrder(order, userId, organization.id, brand.id);
    }
  }

  private async importOrder(
    order: {
      id: string;
      images: Array<{
        height: number | null;
        lookKey: string;
        position: number;
        storageKey: string | null;
        width: number | null;
      }>;
      slug: string;
    },
    userId: string,
    organizationId: string,
    brandId: string,
  ): Promise<void> {
    try {
      await runWithTenantContext({ organizationId }, () =>
        this.prisma.$transaction(async (tx) => {
          // tenant-scope-ignore: event orders belong to no organization; the order is addressed by its own id.
          // sql-risk-audit: ignore bulk-write-tenant-review -- Atomic once-only claim of one order by its own id while unclaimed; event orders have no organization.
          const claimed = await tx.eventOrder.updateMany({
            data: { claimedUserId: userId },
            where: { claimedUserId: null, id: order.id },
          });
          if (claimed.count === 0) {
            return;
          }
          for (const image of order.images) {
            if (!image.storageKey) {
              continue;
            }
            await tx.ingredient.create({
              data: {
                brand: { connect: { id: brandId } },
                category: IngredientCategory.IMAGE,
                generationSource: `event-${order.slug}`,
                metadata: {
                  create: {
                    extension: extensionOf(image.storageKey),
                    height: image.height ?? 0,
                    label: `${order.slug} ${image.lookKey} ${image.position + 1}`,
                    width: image.width ?? 0,
                  },
                },
                organization: { connect: { id: organizationId } },
                origin: IngredientOrigin.GENERATED,
                s3Key: image.storageKey,
                status: IngredientStatus.GENERATED,
                user: { connect: { id: userId } },
              },
            });
          }
        }),
      );
    } catch (error: unknown) {
      // The buyer keeps the private link; a later session tries again.
      this.loggerService.error('Event photo import failed', error);
    }
  }
}
