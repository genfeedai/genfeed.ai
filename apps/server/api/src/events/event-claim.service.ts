import { BetterAuthService } from '@api/auth/better-auth/better-auth.service';
import { maskEventEmail } from '@api/events/event-email.util';
import { EventOrdersService } from '@api/events/event-orders.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';

const DEFAULT_APP_URL = 'https://app.genfeed.ai';
const TRAILING_SLASHES = /\/+$/;
const CLAIM_COOLDOWN_MS = 2 * 60_000;
/**
 * "Open in Genfeed": the buyer asks for a sign-in link, it goes to the
 * address they paid with, and the session that follows imports the order's
 * photos into the account's Library (`EventLibraryImportService`). The route returns nothing that could
 * sign anyone in, so holding the photo link never gives access to an account.
 */
@Traced()
@Injectable()
export class EventClaimService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: EventOrdersService,
    private readonly betterAuth: BetterAuthService,
    private readonly configService: ConfigService,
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
}
