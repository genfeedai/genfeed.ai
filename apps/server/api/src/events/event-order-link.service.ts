import {
  deriveEventOrderToken,
  hashEventOrderToken,
} from '@api/events/event-order-token.util';
import type { EventSlug } from '@genfeedai/contracts/constants';
import { ConfigService } from '@libs/config/config.service';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';

const DEFAULT_PUBLIC_URL = 'https://genfeed.ai';
const TRAILING_SLASHES = /\/+$/;

/** The private link of an order and the public pages it points to. */
@Injectable()
export class EventOrderLinkService {
  constructor(private readonly configService: ConfigService) {}

  tokenFor(orderId: string): string {
    const secret = this.configService.get('BETTER_AUTH_SECRET')?.trim();
    if (!secret) {
      throw new ServiceUnavailableException(
        'Event orders are not configured on this server.',
      );
    }
    return deriveEventOrderToken(orderId, secret);
  }

  tokenHashFor(orderId: string): string {
    return hashEventOrderToken(this.tokenFor(orderId));
  }

  /** The stored form of a token a visitor presents. */
  hashToken(token: string): string {
    return hashEventOrderToken(token);
  }

  publicUrl(): string {
    const configured = this.configService.get('GENFEEDAI_PUBLIC_URL')?.trim();
    return (configured || DEFAULT_PUBLIC_URL).replace(TRAILING_SLASHES, '');
  }

  /** `https://genfeed.ai/fr/christmas`; English has no locale prefix. */
  pageUrl(slug: EventSlug | string, locale: string, path = ''): string {
    const prefix = locale === 'en' ? '' : `/${locale}`;
    return `${this.publicUrl()}${prefix}/${slug}${path}`;
  }

  filmUrl(slug: EventSlug | string, orderId: string, locale: string): string {
    return this.pageUrl(slug, locale, `/film/${this.tokenFor(orderId)}`);
  }

  photosUrl(slug: EventSlug | string, orderId: string, locale: string): string {
    return this.pageUrl(slug, locale, `/photos/${this.tokenFor(orderId)}`);
  }
}
