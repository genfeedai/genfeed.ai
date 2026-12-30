import type { TrackSubscriptionDto } from '@api/collections/subscription-attributions/dto/track-subscription.dto';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { ISubscriptionAttributionsService } from '@genfeedai/contracts/interfaces/billing';
import { Prisma, type SubscriptionAttribution } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Logger } from '@nestjs/common';

type SubscriptionAttributionSource = {
  content: string;
  contentType: string;
  link?: string;
  platform: string;
  sessionId?: string;
};

type SubscriptionAttributionUtm = {
  campaign?: string;
  content?: string;
  medium?: string;
  source?: string;
};

type SubscriptionAttributionMetadata = {
  amount?: number;
  currency?: string;
  email?: string;
  plan?: string;
  source?: SubscriptionAttributionSource;
  status?: string;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  subscribedAt?: string;
  utm?: SubscriptionAttributionUtm;
};

type NormalizedSubscriptionAttribution = Omit<
  SubscriptionAttribution,
  'metadata' | 'stripeSubscriptionId'
> & {
  amount?: number;
  currency?: string;
  metadata?: SubscriptionAttributionMetadata;
  plan?: string;
  source?: SubscriptionAttributionSource;
  stripeSubscriptionId?: string;
  subscribedAt?: Date;
  utm?: SubscriptionAttributionUtm;
};

@Traced()
@Injectable()
export class SubscriptionAttributionsService
  implements ISubscriptionAttributionsService
{
  private readonly logger = new Logger(SubscriptionAttributionsService.name);

  constructor(private readonly prisma: PrismaService) {}

  private isPlainObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  private mergeMetadata(
    current: unknown,
    update: SubscriptionAttributionMetadata,
  ): Prisma.InputJsonValue {
    // Round-trip through JSON so `undefined` optional fields drop out and the
    // merged object is a Prisma-writable JSON value without a cast at the call site.
    return JSON.parse(
      JSON.stringify({
        ...(this.isPlainObject(current) ? current : {}),
        ...update,
      }),
    ) as Prisma.InputJsonValue;
  }

  private normalizeAttribution(
    attribution: SubscriptionAttribution,
  ): NormalizedSubscriptionAttribution {
    const metadata = this.isPlainObject(attribution.metadata)
      ? (attribution.metadata as SubscriptionAttributionMetadata)
      : undefined;
    const subscribedAt =
      metadata?.subscribedAt !== undefined
        ? new Date(metadata.subscribedAt)
        : attribution.createdAt;

    return {
      ...attribution,
      amount: metadata?.amount,
      currency: metadata?.currency,
      metadata,
      plan: metadata?.plan,
      source: metadata?.source,
      stripeSubscriptionId:
        attribution.stripeSubscriptionId ?? metadata?.stripeSubscriptionId,
      subscribedAt: Number.isNaN(subscribedAt.getTime())
        ? undefined
        : subscribedAt,
      utm: metadata?.utm,
    };
  }

  private async updateExistingAttribution(
    existingAttribution: NormalizedSubscriptionAttribution,
    dto: TrackSubscriptionDto,
    baseMetadata: SubscriptionAttributionMetadata,
  ): Promise<NormalizedSubscriptionAttribution> {
    const updated = await this.prisma.subscriptionAttribution.update({
      data: {
        channel: dto.sourcePlatform ?? existingAttribution.channel,
        metadata: this.mergeMetadata(existingAttribution.metadata, {
          ...baseMetadata,
          subscribedAt:
            existingAttribution.metadata?.subscribedAt ??
            new Date().toISOString(),
        }),
        referrer: dto.utm?.source ?? existingAttribution.referrer,
        sourceContentId:
          dto.sourceContentId ?? existingAttribution.sourceContentId,
        sourceLinkId: dto.sourceLinkId ?? existingAttribution.sourceLinkId,
        userId: dto.userId,
      },
      where: {
        id: existingAttribution.id,
        organizationId: existingAttribution.organizationId,
      },
    });

    this.logger.log(`Subscription attribution updated`, {
      content: baseMetadata.source?.content,
      platform: baseMetadata.source?.platform,
      subscriptionId: dto.stripeSubscriptionId,
    });

    return this.normalizeAttribution(updated);
  }

  /**
   * Track subscription with attribution
   */
  async trackSubscription(
    dto: TrackSubscriptionDto,
    organizationId: string,
  ): Promise<NormalizedSubscriptionAttribution> {
    const currency = dto.currency ? dto.currency.toUpperCase() : 'USD';
    const source = this.buildSourceFromDto(dto);
    const utm = this.buildUtmFromDto(dto);

    const existing = await this.prisma.subscriptionAttribution.findUnique({
      where: {
        organizationId_stripeSubscriptionId: {
          organizationId,
          stripeSubscriptionId: dto.stripeSubscriptionId,
        },
      },
    });
    const existingAttribution = existing
      ? this.normalizeAttribution(existing)
      : undefined;

    const baseMetadata: SubscriptionAttributionMetadata = {
      amount: dto.amount,
      currency,
      email: dto.email,
      plan: dto.plan,
      status: 'active',
      stripeCustomerId: dto.stripeCustomerId,
      stripeSubscriptionId: dto.stripeSubscriptionId,
    };

    if (source) {
      baseMetadata.source = source;
    }

    if (utm) {
      baseMetadata.utm = utm;
    }

    if (dto.sessionId && !baseMetadata.source) {
      baseMetadata.source = {
        content: dto.sourceContentId ?? 'unknown',
        contentType: dto.sourceContentType ?? 'unknown',
        link: dto.sourceLinkId,
        platform: dto.sourcePlatform ?? 'unknown',
        sessionId: dto.sessionId,
      };
    }

    if (existingAttribution) {
      return this.updateExistingAttribution(
        existingAttribution,
        dto,
        baseMetadata,
      );
    }

    try {
      const attribution = await this.prisma.subscriptionAttribution.create({
        data: {
          channel: dto.sourcePlatform,
          metadata: {
            ...baseMetadata,
            subscribedAt: new Date().toISOString(),
          },
          organizationId,
          referrer: dto.utm?.source,
          sourceContentId: dto.sourceContentId,
          sourceLinkId: dto.sourceLinkId,
          stripeSubscriptionId: dto.stripeSubscriptionId,
          userId: dto.userId,
        },
      });

      this.logger.log(`Subscription attribution tracked`, {
        content: baseMetadata.source?.content,
        platform: baseMetadata.source?.platform,
        subscriptionId: dto.stripeSubscriptionId,
      });

      return this.normalizeAttribution(attribution);
    } catch (error: unknown) {
      if ((error as { code?: unknown }).code !== 'P2002') {
        throw error;
      }

      const winner = await this.prisma.subscriptionAttribution.findUnique({
        where: {
          organizationId_stripeSubscriptionId: {
            organizationId,
            stripeSubscriptionId: dto.stripeSubscriptionId,
          },
        },
      });
      if (!winner) {
        throw error;
      }

      return this.updateExistingAttribution(
        this.normalizeAttribution(winner),
        dto,
        baseMetadata,
      );
    }
  }

  private buildSourceFromDto(
    dto: TrackSubscriptionDto,
  ): SubscriptionAttributionSource | undefined {
    if (!dto.sourceContentId) {
      return undefined;
    }

    return {
      content: dto.sourceContentId,
      contentType: dto.sourceContentType || 'unknown',
      link: dto.sourceLinkId,
      platform: dto.sourcePlatform || 'unknown',
      sessionId: dto.sessionId,
    };
  }

  private buildUtmFromDto(
    dto: TrackSubscriptionDto,
  ): SubscriptionAttributionUtm | undefined {
    if (!dto.utm) {
      return undefined;
    }

    const { source, medium, campaign, content } = dto.utm;

    if (!source && !medium && !campaign && !content) {
      return undefined;
    }

    return {
      campaign,
      content,
      medium,
      source,
    };
  }
}
