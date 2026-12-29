import { UserSetupService } from '@api/collections/users/services/user-setup.service';
import { equalsIgnoringCase } from '@api/helpers/utils/like-pattern/like-pattern.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  AssetScope,
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  MetadataExtension,
} from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const MAX_ORDERS_PER_SESSION = 5;
/** Orders older than the private link's lifetime are not imported by a later sign-in. */
const IMPORT_WINDOW_MS = 30 * 24 * 60 * 60_000;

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

interface ImportableOrder {
  id: string;
  images: Array<{
    height: number | null;
    lookKey: string;
    position: number;
    storageKey: string | null;
    width: number | null;
  }>;
  slug: string;
}

const IMPORTABLE_SELECT = {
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
} as const;

/**
 * Puts a paid event order's photos into the Library of the Genfeed account that
 * owns the buyer's address. Only a verified address counts, so typing someone
 * else's email at checkout never reaches their account by sign-in. Each order
 * imports once.
 */
@Traced()
@Injectable()
export class EventLibraryImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly userSetup: UserSetupService,
    private readonly loggerService: LoggerService,
  ) {}

  /**
   * A session was created for this user: every unclaimed ready order paid
   * with their verified address moves into their Library, whether or not the
   * buyer pressed "Open in Genfeed".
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
      select: IMPORTABLE_SELECT,
      take: MAX_ORDERS_PER_SESSION,
      where: {
        film: null,
        claimedUserId: null,
        email: equalsIgnoringCase(user.email),
        isDeleted: false,
        readyAt: { gt: new Date(Date.now() - IMPORT_WINDOW_MS) },
        status: 'ready',
      },
    });
    await this.importOrders(orders, userId, user.email);
  }

  /**
   * An order just became ready: when its address already belongs to a verified
   * account, the photos go straight into that account's Library.
   */
  async attachReadyOrder(orderId: string): Promise<void> {
    // tenant-scope-ignore: event orders belong to no organization; the order is addressed by its own id.
    const order = await this.prisma.eventOrder.findFirst({
      select: { ...IMPORTABLE_SELECT, email: true },
      where: {
        film: null,
        claimedUserId: null,
        id: orderId,
        isDeleted: false,
        status: 'ready',
      },
    });
    if (!order) {
      return;
    }
    // tenant-scope-ignore: users belong to no organization; the account is found by the verified buyer address.
    const user = await this.prisma.user.findFirst({
      select: { email: true, id: true },
      where: {
        email: equalsIgnoringCase(order.email),
        emailVerified: true,
      },
    });
    if (!user?.email) {
      return;
    }
    await this.importOrders([order], user.id, user.email);
  }

  private async importOrders(
    orders: ImportableOrder[],
    userId: string,
    email: string,
  ): Promise<void> {
    if (orders.length === 0) {
      return;
    }
    const { brand, organization } =
      await this.userSetup.initializeUserResources(userId, undefined, {
        email,
      });
    for (const order of orders) {
      await this.importOrder(order, userId, organization.id, brand.id);
    }
  }

  private async importOrder(
    order: ImportableOrder,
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
                scope: AssetScope.BRAND,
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
