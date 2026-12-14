import {
  type NewsletterBrandLook,
  NewsletterEmailService,
} from '@api/collections/newsletter-sends/services/newsletter-email.service';
import {
  createNewsletterToken,
  type NewsletterTokenPurpose,
} from '@api/collections/newsletter-sends/utils/newsletter-token.util';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Capabilities issued only for scoped mail and previews, never a public archive. */
@Traced()
@Injectable()
export class NewsletterDeliveryLinksService {
  constructor(
    private readonly emails: NewsletterEmailService,
    private readonly config: ConfigService,
  ) {}

  async getDeliveryLook(
    organizationId: string,
    brandId: string,
  ): Promise<NewsletterBrandLook> {
    const look = await this.emails.getBrandLook(organizationId, brandId);
    // Keep a stable URL in the message. The redirect signs a fresh CDN URL on each read.
    for (const role of ['logo', 'banner'] as const) {
      const field = `${role}Url` as const;
      if (look.brand[field]) {
        look.brand[field] = this.emails.brandAssetUrl(
          this.sign(`brand-${role}`, look.brandId),
          role,
        );
      }
    }
    return look;
  }

  testUnsubscribeUrl(issueId: string): string {
    const token = this.sign('test-unsubscribe', issueId);
    return new URL(`../unsubscribe/${token}`, this.emails.issueWebUrl(issueId))
      .href;
  }

  private sign(purpose: NewsletterTokenPurpose, id: string): string {
    return createNewsletterToken(
      this.config.get('TOKEN_ENCRYPTION_KEY') ?? '',
      purpose,
      id,
    );
  }
}
