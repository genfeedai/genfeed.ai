import type { IPublisher, ServerPublisherFactory } from '@api/index';
import { BeehiivPublisherService } from '@api/services/integrations/publishers/beehiiv-publisher.service';
import { BlueskyPublisherService } from '@api/services/integrations/publishers/bluesky-publisher.service';
import { DevtoPublisherService } from '@api/services/integrations/publishers/devto-publisher.service';
import { DiscordPublisherService } from '@api/services/integrations/publishers/discord-publisher.service';
import { FacebookPublisherService } from '@api/services/integrations/publishers/facebook-publisher.service';
import { FanvuePublisherService } from '@api/services/integrations/publishers/fanvue-publisher.service';
import { GenfeedPublisherService } from '@api/services/integrations/publishers/genfeed-publisher.service';
import { GhostPublisherService } from '@api/services/integrations/publishers/ghost-publisher.service';
import { GoogleBusinessPublisherService } from '@api/services/integrations/publishers/google-business-publisher.service';
import { InstagramPublisherService } from '@api/services/integrations/publishers/instagram-publisher.service';
import type {
  FollowUpPublishContext,
  PreparedProviderUpload,
  PublishContext,
  PublisherPostInput,
  PublishResult,
  ServerPublisherIngredientInput,
  ThreadChild,
} from '@api/services/integrations/publishers/interfaces/publisher.interface';
import { LinkedInPublisherService } from '@api/services/integrations/publishers/linkedin-publisher.service';
import { MastodonPublisherService } from '@api/services/integrations/publishers/mastodon-publisher.service';
import { MediumPublisherService } from '@api/services/integrations/publishers/medium-publisher.service';
import { PinterestPublisherService } from '@api/services/integrations/publishers/pinterest-publisher.service';
import {
  cleanFollowUpLinks,
  cleanPublishContextLinks,
  cleanThreadChildLinks,
} from '@api/services/integrations/publishers/publisher-link-cleaner.util';
import { RedditPublisherService } from '@api/services/integrations/publishers/reddit-publisher.service';
import { ShopifyPublisherService } from '@api/services/integrations/publishers/shopify-publisher.service';
import { SlackPublisherService } from '@api/services/integrations/publishers/slack-publisher.service';
import { SnapchatPublisherService } from '@api/services/integrations/publishers/snapchat-publisher.service';
import { TelegramPublisherService } from '@api/services/integrations/publishers/telegram-publisher.service';
import { ThreadsPublisherService } from '@api/services/integrations/publishers/threads-publisher.service';
import { TikTokPublisherService } from '@api/services/integrations/publishers/tiktok-publisher.service';
import { TwitterPublisherService } from '@api/services/integrations/publishers/twitter-publisher.service';
import { WhatsappPublisherService } from '@api/services/integrations/publishers/whatsapp-publisher.service';
import { WordpressPublisherService } from '@api/services/integrations/publishers/wordpress-publisher.service';
import { YouTubePublisherService } from '@api/services/integrations/publishers/youtube-publisher.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import {
  CredentialPlatform,
  fromPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import { readChannelSettingString } from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import { INSTAGRAM_COVER_IMAGE_SETTING_KEY } from '@genfeedai/contracts/api-types/contracts/instagram-publishing.contract';
import { PostFollowUpAction } from '@genfeedai/contracts/api-types/contracts/post-follow-up.contract';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, type OnModuleInit, type Type } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

/** Every publisher this module registers, by the platform it publishes to. */
const PUBLISHER_PROVIDERS: ReadonlyArray<
  readonly [CredentialPlatform, Type<IPublisher>]
> = [
  [CredentialPlatform.TWITTER, TwitterPublisherService],
  [CredentialPlatform.INSTAGRAM, InstagramPublisherService],
  [CredentialPlatform.TIKTOK, TikTokPublisherService],
  [CredentialPlatform.YOUTUBE, YouTubePublisherService],
  [CredentialPlatform.FACEBOOK, FacebookPublisherService],
  [CredentialPlatform.LINKEDIN, LinkedInPublisherService],
  [CredentialPlatform.PINTEREST, PinterestPublisherService],
  [CredentialPlatform.REDDIT, RedditPublisherService],
  [CredentialPlatform.THREADS, ThreadsPublisherService],
  [CredentialPlatform.FANVUE, FanvuePublisherService],
  [CredentialPlatform.WORDPRESS, WordpressPublisherService],
  [CredentialPlatform.SNAPCHAT, SnapchatPublisherService],
  [CredentialPlatform.WHATSAPP, WhatsappPublisherService],
  [CredentialPlatform.MASTODON, MastodonPublisherService],
  [CredentialPlatform.GHOST, GhostPublisherService],
  [CredentialPlatform.GOOGLE_BUSINESS, GoogleBusinessPublisherService],
  [CredentialPlatform.SHOPIFY, ShopifyPublisherService],
  [CredentialPlatform.BEEHIIV, BeehiivPublisherService],
  [CredentialPlatform.MEDIUM, MediumPublisherService],
  [CredentialPlatform.DEV_TO, DevtoPublisherService],
  [CredentialPlatform.GENFEED, GenfeedPublisherService],
  [CredentialPlatform.BLUESKY, BlueskyPublisherService],
  [CredentialPlatform.DISCORD, DiscordPublisherService],
  [CredentialPlatform.SLACK, SlackPublisherService],
  [CredentialPlatform.TELEGRAM, TelegramPublisherService],
];

/**
 * Factory service to get the appropriate publisher for a platform
 */
@Traced()
@Injectable()
export class PublisherFactoryService
  implements ServerPublisherFactory, OnModuleInit
{
  private readonly publishers = new Map<CredentialPlatform, IPublisher>();

  constructor(
    private readonly moduleRef: ModuleRef,
    private readonly authorizedMediaUrlService: AuthorizedMediaUrlService,
    private readonly configService: ConfigService,
  ) {}

  onModuleInit(): void {
    // All publishers are required providers of this module. Strict lookup
    // keeps a missing registration a boot error instead of a publish failure.
    for (const [platform, provider] of PUBLISHER_PROVIDERS) {
      const publisher = this.moduleRef.get<IPublisher>(provider);
      this.publishers.set(
        platform,
        this.cleanPublisherLinks(
          this.configService.isAuthorizedMediaDeliveryEnabled
            ? this.authorizePublisher(publisher)
            : publisher,
        ),
      );
    }
  }

  /**
   * Every publisher is handed out through this wrapper, so no publish path can
   * send a YouTube link that carries tracking parameters.
   */
  private cleanPublisherLinks(publisher: IPublisher): IPublisher {
    // Forwarding only, as in authorizePublisher below.
    const publishToProvider = publisher.publish.bind(publisher);
    return {
      platform: publisher.platform,
      supportsCarousel: publisher.supportsCarousel,
      supportsDocuments: publisher.supportsDocuments,
      supportsImages: publisher.supportsImages,
      supportsTextOnly: publisher.supportsTextOnly,
      supportsThreads: publisher.supportsThreads,
      supportsVideos: publisher.supportsVideos,
      buildPostUrl: publisher.buildPostUrl.bind(publisher),
      validatePost: (context, mediaInfo) =>
        publisher.validatePost(cleanPublishContextLinks(context), mediaInfo),
      publish: (context) =>
        publishToProvider(cleanPublishContextLinks(context)),
      ...(publisher.verifyPublished
        ? {
            verifyPublished: (context, attemptStartedAt) =>
              publisher.verifyPublished?.(
                cleanPublishContextLinks(context),
                attemptStartedAt,
              ) as Promise<PublishResult | null>,
          }
        : {}),
      ...(publisher.prepareUpload && publisher.publishPrepared
        ? {
            prepareUpload: (context) =>
              publisher.prepareUpload?.(
                cleanPublishContextLinks(context),
              ) as Promise<PreparedProviderUpload | null>,
            publishPrepared: (context, upload) =>
              publisher.publishPrepared?.(
                cleanPublishContextLinks(context),
                upload,
              ) as Promise<PublishResult>,
          }
        : {}),
      ...(publisher.publishFollowUp
        ? {
            followUpActions: publisher.followUpActions,
            publishFollowUp: (context) =>
              publisher.publishFollowUp?.(
                cleanFollowUpLinks(context),
              ) as Promise<PublishResult>,
          }
        : {}),
      ...(publisher.publishThreadChildren
        ? {
            publishThreadChildren: async (context, children, externalId) =>
              publisher.publishThreadChildren?.(
                cleanPublishContextLinks(context),
                children.map(cleanThreadChildLinks),
                externalId,
              ),
          }
        : {}),
    };
  }

  private authorizePublisher(publisher: IPublisher): IPublisher {
    // Forwarding only: the provider call is made by the documented workflow
    // action adapter that receives this wrapper, never decided here.
    const publishToProvider = publisher.publish.bind(publisher);
    return {
      platform: publisher.platform,
      supportsCarousel: publisher.supportsCarousel,
      supportsDocuments: publisher.supportsDocuments,
      supportsImages: publisher.supportsImages,
      supportsTextOnly: publisher.supportsTextOnly,
      supportsThreads: publisher.supportsThreads,
      supportsVideos: publisher.supportsVideos,
      buildPostUrl: publisher.buildPostUrl.bind(publisher),
      validatePost: publisher.validatePost.bind(publisher),
      ...(publisher.verifyPublished
        ? { verifyPublished: publisher.verifyPublished.bind(publisher) }
        : {}),
      publish: async (context) => {
        const { hydratedContext } = await this.hydrateMedia(context);
        return publishToProvider(hydratedContext);
      },
      ...(publisher.prepareUpload && publisher.publishPrepared
        ? {
            prepareUpload: async (context: PublishContext) => {
              const { hydratedContext } = await this.hydrateMedia(context);
              return publisher.prepareUpload?.(hydratedContext) ?? null;
            },
            // The media was fetched when the upload was made.
            publishPrepared: publisher.publishPrepared.bind(publisher),
          }
        : {}),
      ...(publisher.publishFollowUp
        ? {
            followUpActions: publisher.followUpActions,
            publishFollowUp: async (context: FollowUpPublishContext) =>
              publisher.publishFollowUp?.(
                await this.hydrateFollowUpMedia(context),
              ) as Promise<PublishResult>,
          }
        : {}),
      ...(publisher.publishThreadChildren
        ? {
            publishThreadChildren: async (
              context: PublishContext,
              children: ThreadChild[],
              parentExternalId: string,
            ) => {
              const { hydratedContext, hydratedChildren } =
                await this.hydrateMedia(context, children);
              return publisher.publishThreadChildren?.(
                hydratedContext,
                hydratedChildren,
                parentExternalId,
              );
            },
          }
        : {}),
    };
  }

  private async hydrateFollowUpMedia(
    context: FollowUpPublishContext,
  ): Promise<FollowUpPublishContext> {
    // Native quotes, reposts and reshares use the provider id alone.
    const ingredients =
      context.action === PostFollowUpAction.STORY_PROMOTION
        ? context.source.ingredients
        : [];
    const { hydrateIngredients } = await this.executionMedia(
      context,
      ingredients,
    );
    return {
      ...context,
      source: {
        ...context.source,
        ingredients: hydrateIngredients(ingredients),
      },
    };
  }

  private async executionMedia(
    context: Pick<PublishContext, 'organization' | 'organizationId'>,
    allIngredients: PublisherPostInput['ingredients'],
    coverImageId?: string,
  ) {
    if (
      !context.organizationId ||
      context.organization?.id !== context.organizationId
    ) {
      throw new Error('Publisher execution organization does not match');
    }
    const getId = (
      ingredient: ServerPublisherIngredientInput | string,
    ): string => {
      const id =
        typeof ingredient === 'string' ? ingredient : ingredient.id?.toString();
      if (!id?.trim()) {
        throw new Error('Publisher ingredient has no canonical ID');
      }
      return id;
    };
    const ids = [
      ...new Set([
        ...allIngredients.map(getId),
        ...(coverImageId ? [coverImageId] : []),
      ]),
    ];
    const urls = ids.length
      ? await this.authorizedMediaUrlService.issuePostPublish(
          context.organizationId,
          ids,
        )
      : new Map<string, string>();
    const hydrateIngredients = (
      ingredients: PublisherPostInput['ingredients'],
    ): ServerPublisherIngredientInput[] =>
      ingredients.map((ingredient) => {
        const id = getId(ingredient);
        const mediaUrl = urls.get(id);
        if (!mediaUrl) {
          throw new Error(
            'Publisher ingredient has no authorized execution URL',
          );
        }
        return {
          ...(typeof ingredient === 'object' && ingredient.category
            ? { category: ingredient.category }
            : {}),
          ...(typeof ingredient === 'object' && ingredient.altText
            ? { altText: ingredient.altText }
            : {}),
          id,
          mediaUrl,
        };
      });
    return { hydrateIngredients, urls };
  }

  private async hydrateMedia(
    context: PublishContext,
    children: ThreadChild[] = [],
  ): Promise<{
    hydratedContext: PublishContext;
    hydratedChildren: ThreadChild[];
  }> {
    const allIngredients = [
      ...(context.post.ingredients || []),
      ...children.flatMap((child) => child.ingredients || []),
    ];
    const coverImageId = readChannelSettingString(
      context.settings,
      INSTAGRAM_COVER_IMAGE_SETTING_KEY,
    )?.trim();
    const { hydrateIngredients, urls } = await this.executionMedia(
      context,
      allIngredients,
      coverImageId,
    );
    return {
      hydratedContext: {
        ...context,
        ...(coverImageId ? { coverImageUrl: urls.get(coverImageId) } : {}),
        post: {
          ...context.post,
          ingredients: hydrateIngredients(context.post.ingredients || []),
        },
      },
      hydratedChildren: children.map((child) => ({
        ...child,
        ingredients: hydrateIngredients(child.ingredients || []),
      })),
    };
  }

  /**
   * Get the publisher for a specific platform
   * @param platform The platform to get the publisher for
   * @returns The publisher for the platform, or null if not supported
   */
  getPublisher(platform: string): IPublisher | null {
    const domainPlatform = fromPrismaCredentialPlatform(platform);
    if (!domainPlatform) {
      return null;
    }
    return this.publishers.get(domainPlatform) || null;
  }

  /**
   * Check if a platform is supported
   * @param platform The platform to check
   * @returns True if the platform is supported
   */
  isSupported(platform: string): boolean {
    const domainPlatform = fromPrismaCredentialPlatform(platform);
    if (!domainPlatform) {
      return false;
    }
    return this.publishers.has(domainPlatform);
  }

  /**
   * Get all supported platforms
   * @returns Array of supported platforms
   */
  getSupportedPlatforms(): CredentialPlatform[] {
    return Array.from(this.publishers.keys());
  }
}
