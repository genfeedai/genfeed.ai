/**
 * @fileoverview Tests for PublisherFactoryService
 * @description Tests covering getPublisher(), isSupported(), getSupportedPlatforms()
 */

import type { IPublisher } from '@api/index';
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
  MediaInfo,
  PublishContext,
} from '@api/services/integrations/publishers/interfaces/publisher.interface';
import { LinkedInPublisherService } from '@api/services/integrations/publishers/linkedin-publisher.service';
import { MastodonPublisherService } from '@api/services/integrations/publishers/mastodon-publisher.service';
import { MediumPublisherService } from '@api/services/integrations/publishers/medium-publisher.service';
import { PinterestPublisherService } from '@api/services/integrations/publishers/pinterest-publisher.service';
import { PublisherFactoryService } from '@api/services/integrations/publishers/publisher-factory.service';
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
import { CredentialPlatform } from '@genfeedai/contracts';
import { ConfigService } from '@libs/config/config.service';
import { Test, type TestingModule } from '@nestjs/testing';

function mockPublisher(platform: CredentialPlatform) {
  return {
    buildPostUrl: vi.fn().mockReturnValue('https://example.com/post/123'),
    platform,
    publish: vi.fn().mockResolvedValue({ success: true }),
    publishThreadChildren: vi.fn().mockResolvedValue(undefined),
    supportsCarousel: false,
    supportsImages: true,
    supportsTextOnly: true,
    supportsThreads: false,
    supportsVideos: false,
    validatePost: vi.fn().mockReturnValue({ valid: true }),
  };
}

describe('PublisherFactoryService', () => {
  let service: PublisherFactoryService;
  let twitter: ReturnType<typeof mockPublisher> & {
    followUpActions: string[];
    publishFollowUp: ReturnType<typeof vi.fn>;
  };
  const issuePostPublish = vi.fn();
  const config = { isAuthorizedMediaDeliveryEnabled: true };

  beforeEach(async () => {
    issuePostPublish.mockReset();
    config.isAuthorizedMediaDeliveryEnabled = true;
    twitter = {
      ...mockPublisher(CredentialPlatform.TWITTER),
      followUpActions: ['story_promotion'],
      publishFollowUp: vi.fn().mockResolvedValue({ success: true }),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PublisherFactoryService,
        { provide: ConfigService, useValue: config },
        {
          provide: AuthorizedMediaUrlService,
          useValue: { issuePostPublish },
        },
        {
          provide: TwitterPublisherService,
          useValue: twitter,
        },
        {
          provide: InstagramPublisherService,
          useValue: mockPublisher(CredentialPlatform.INSTAGRAM),
        },
        {
          provide: TikTokPublisherService,
          useValue: mockPublisher(CredentialPlatform.TIKTOK),
        },
        {
          provide: YouTubePublisherService,
          useValue: mockPublisher(CredentialPlatform.YOUTUBE),
        },
        {
          provide: FacebookPublisherService,
          useValue: mockPublisher(CredentialPlatform.FACEBOOK),
        },
        {
          provide: LinkedInPublisherService,
          useValue: mockPublisher(CredentialPlatform.LINKEDIN),
        },
        {
          provide: PinterestPublisherService,
          useValue: mockPublisher(CredentialPlatform.PINTEREST),
        },
        {
          provide: RedditPublisherService,
          useValue: mockPublisher(CredentialPlatform.REDDIT),
        },
        {
          provide: ThreadsPublisherService,
          useValue: mockPublisher(CredentialPlatform.THREADS),
        },
        {
          provide: FanvuePublisherService,
          useValue: mockPublisher(CredentialPlatform.FANVUE),
        },
        {
          provide: WordpressPublisherService,
          useValue: mockPublisher(CredentialPlatform.WORDPRESS),
        },
        {
          provide: SnapchatPublisherService,
          useValue: mockPublisher(CredentialPlatform.SNAPCHAT),
        },
        {
          provide: WhatsappPublisherService,
          useValue: mockPublisher(CredentialPlatform.WHATSAPP),
        },
        {
          provide: MastodonPublisherService,
          useValue: mockPublisher(CredentialPlatform.MASTODON),
        },
        {
          provide: MediumPublisherService,
          useValue: mockPublisher(CredentialPlatform.MEDIUM),
        },
        {
          provide: DevtoPublisherService,
          useValue: mockPublisher(CredentialPlatform.DEV_TO),
        },
        {
          provide: BlueskyPublisherService,
          useValue: mockPublisher(CredentialPlatform.BLUESKY),
        },
        {
          provide: GenfeedPublisherService,
          useValue: mockPublisher(CredentialPlatform.GENFEED),
        },
        {
          provide: GhostPublisherService,
          useValue: mockPublisher(CredentialPlatform.GHOST),
        },
        {
          provide: GoogleBusinessPublisherService,
          useValue: mockPublisher(CredentialPlatform.GOOGLE_BUSINESS),
        },
        {
          provide: ShopifyPublisherService,
          useValue: mockPublisher(CredentialPlatform.SHOPIFY),
        },
        {
          provide: BeehiivPublisherService,
          useValue: mockPublisher(CredentialPlatform.BEEHIIV),
        },
        {
          provide: DiscordPublisherService,
          useValue: mockPublisher(CredentialPlatform.DISCORD),
        },
        {
          provide: SlackPublisherService,
          useValue: mockPublisher(CredentialPlatform.SLACK),
        },
        {
          provide: TelegramPublisherService,
          useValue: mockPublisher(CredentialPlatform.TELEGRAM),
        },
      ],
    }).compile();

    await module.init();
    service = module.get<PublisherFactoryService>(PublisherFactoryService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('fails application initialization when a required publisher is unregistered', async () => {
    const module = await Test.createTestingModule({
      providers: [
        PublisherFactoryService,
        { provide: ConfigService, useValue: config },
        {
          provide: AuthorizedMediaUrlService,
          useValue: { issuePostPublish },
        },
      ],
    }).compile();

    await expect(module.init()).rejects.toThrow(/TwitterPublisherService/);
  });

  describe('getPublisher()', () => {
    it('should return the twitter publisher for TWITTER platform', () => {
      const publisher = service.getPublisher(CredentialPlatform.TWITTER);
      expect(publisher).toBeDefined();
      expect(publisher?.platform).toBe(CredentialPlatform.TWITTER);
    });

    it('resolves a Prisma SCREAMING platform onto the domain publisher', () => {
      const publisher = service.getPublisher('TWITTER');
      expect(publisher).toBeDefined();
      expect(publisher?.platform).toBe(CredentialPlatform.TWITTER);
      expect(service.getPublisher('INSTAGRAM')?.platform).toBe(
        CredentialPlatform.INSTAGRAM,
      );
    });

    it('should return the instagram publisher for INSTAGRAM platform', () => {
      const publisher = service.getPublisher(CredentialPlatform.INSTAGRAM);
      expect(publisher).toBeDefined();
      expect(publisher?.platform).toBe(CredentialPlatform.INSTAGRAM);
    });

    it('should return the threads publisher for THREADS platform', () => {
      const publisher = service.getPublisher(CredentialPlatform.THREADS);
      expect(publisher).toBeDefined();
      expect(publisher?.platform).toBe(CredentialPlatform.THREADS);
    });

    it.each([
      CredentialPlatform.DISCORD,
      CredentialPlatform.SLACK,
      CredentialPlatform.TELEGRAM,
    ])('should return a publisher for the %s platform', (platform) => {
      expect(service.getPublisher(platform)?.platform).toBe(platform);
      expect(service.isSupported(platform)).toBe(true);
    });

    it('should return the mastodon publisher for MASTODON platform', () => {
      const publisher = service.getPublisher(CredentialPlatform.MASTODON);
      expect(publisher?.platform).toBe(CredentialPlatform.MASTODON);
    });

    it('should return the medium publisher for MEDIUM platform', () => {
      const publisher = service.getPublisher(CredentialPlatform.MEDIUM);
      expect(publisher?.platform).toBe(CredentialPlatform.MEDIUM);
    });

    it('should return the dev.to publisher for DEV_TO platform', () => {
      const publisher = service.getPublisher(CredentialPlatform.DEV_TO);
      expect(publisher?.platform).toBe(CredentialPlatform.DEV_TO);
    });

    it('should return the beehiiv publisher for BEEHIIV platform', () => {
      const publisher = service.getPublisher(CredentialPlatform.BEEHIIV);
      expect(publisher?.platform).toBe(CredentialPlatform.BEEHIIV);
    });

    it('should return null for an unsupported platform', () => {
      const publisher = service.getPublisher(
        'UNSUPPORTED_PLATFORM' as CredentialPlatform,
      );
      expect(publisher).toBeNull();
    });

    it('should return distinct publisher instances for different platforms', () => {
      const twitter = service.getPublisher(CredentialPlatform.TWITTER);
      const instagram = service.getPublisher(CredentialPlatform.INSTAGRAM);
      expect(twitter).not.toBe(instagram);
    });
  });

  describe('YouTube links', () => {
    const DIRTY = 'Watch https://youtu.be/dQw4w9WgXcQ?utm_source=x&si=abc now';
    const CLEAN = 'Watch https://www.youtube.com/watch?v=dQw4w9WgXcQ now';

    it.each([true, false])(
      'reach a provider clean on every path (authorized media: %s)',
      async (isAuthorized) => {
        config.isAuthorizedMediaDeliveryEnabled = isAuthorized;
        service.onModuleInit();
        issuePostPublish.mockResolvedValue(new Map());
        const organization = { id: 'org-1' };
        const publisher = service.getPublisher('TWITTER');
        const context = {
          organization,
          organizationId: 'org-1',
          post: { description: DIRTY, ingredients: [], label: DIRTY },
          settings: { firstComment: DIRTY, isEnabled: true },
        } as unknown as PublishContext;

        const mediaInfo = { hasImages: true } as unknown as MediaInfo;
        publisher?.validatePost(context, mediaInfo);
        await publisher?.publish(context);
        await publisher?.publishThreadChildren?.(
          context,
          [{ description: DIRTY, id: 'child-1' }],
          'ext-1',
        );
        await publisher?.publishFollowUp?.({
          action: 'quote',
          commentary: DIRTY,
          organization,
          organizationId: 'org-1',
          settings: {},
          source: { ingredients: [] },
        } as never);

        const cleanContext = {
          post: { description: CLEAN, label: CLEAN },
          settings: { firstComment: CLEAN, isEnabled: true },
        };
        expect(twitter.validatePost.mock.calls[0][0]).toMatchObject(
          cleanContext,
        );
        expect(twitter.validatePost.mock.calls[0][1]).toBe(mediaInfo);
        expect(twitter.publish.mock.calls[0][0]).toMatchObject(cleanContext);
        expect(twitter.publishThreadChildren.mock.calls[0][1]).toMatchObject([
          { description: CLEAN },
        ]);
        expect(twitter.publishFollowUp.mock.calls[0][0]).toMatchObject({
          commentary: CLEAN,
        });
      },
    );
  });

  describe('authorized execution media', () => {
    function context(
      ingredients: PublishContext['post']['ingredients'],
    ): PublishContext {
      return {
        organization: { id: 'org-1' },
        organizationId: 'org-1',
        brandId: 'brand-1',
        credential: {},
        postId: 'post-1',
        settings: {},
        post: {
          id: 'post-1',
          ingredients,
          category: 'image',
          description: 'caption',
        },
      } as unknown as PublishContext;
    }

    it('reissues provider URLs from canonical IDs instead of accepting caller URLs', async () => {
      issuePostPublish.mockResolvedValue(
        new Map([
          ['ingredient-1', 'https://signed.test/random-object?grant=1'],
        ]),
      );
      const original = context([
        { id: 'ingredient-1', mediaUrl: 'http://169.254.169.254/metadata' },
      ]);
      await service.getPublisher('TWITTER')?.publish(original);
      expect(issuePostPublish).toHaveBeenCalledWith('org-1', ['ingredient-1']);
      expect(twitter.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          post: expect.objectContaining({
            ingredients: [
              {
                id: 'ingredient-1',
                mediaUrl: 'https://signed.test/random-object?grant=1',
              },
            ],
          }),
        }),
      );
      expect(original.post.ingredients).toEqual([
        { id: 'ingredient-1', mediaUrl: 'http://169.254.169.254/metadata' },
      ]);
    });

    it('reissues the media a follow-up publishes again from canonical IDs', async () => {
      issuePostPublish.mockResolvedValue(
        new Map([['ingredient-1', 'https://signed.test/one?grant=1']]),
      );

      const wrapped = service.getPublisher('TWITTER');
      expect(wrapped?.followUpActions).toEqual(['story_promotion']);
      await wrapped?.publishFollowUp?.({
        action: 'story_promotion',
        organization: { id: 'org-1' },
        organizationId: 'org-1',
        source: {
          externalId: 'ext-1',
          ingredients: [
            { id: 'ingredient-1', mediaUrl: 'http://169.254.169.254/metadata' },
          ],
          isVideo: false,
          postId: 'post-1',
        },
      } as never);

      expect(issuePostPublish).toHaveBeenCalledWith('org-1', ['ingredient-1']);
      expect(
        twitter.publishFollowUp.mock.calls[0][0].source.ingredients,
      ).toEqual([
        { id: 'ingredient-1', mediaUrl: 'https://signed.test/one?grant=1' },
      ]);
    });

    it('reposts by provider id even when original media is no longer available', async () => {
      issuePostPublish.mockRejectedValue(new Error('Media unavailable'));
      await expect(
        service.getPublisher('TWITTER')?.publishFollowUp?.({
          action: 'repost',
          organization: { id: 'org-1' },
          organizationId: 'org-1',
          source: { externalId: 'ext-1', ingredients: [{ id: 'old-media' }] },
        } as never),
      ).resolves.toMatchObject({ success: true });
    });

    it('refuses a follow-up run for another organization', async () => {
      await expect(
        service.getPublisher('TWITTER')?.publishFollowUp?.({
          organization: { id: 'org-2' },
          organizationId: 'org-1',
          source: { ingredients: [] },
        } as never),
      ).rejects.toThrow(/organization does not match/);
      expect(twitter.publishFollowUp).not.toHaveBeenCalled();
    });

    it('offers no follow-up on a publisher that has none', () => {
      expect(
        service.getPublisher('INSTAGRAM')?.publishFollowUp,
      ).toBeUndefined();
    });

    it("keeps an image's alt text beside its reissued URL", async () => {
      issuePostPublish.mockResolvedValue(
        new Map([['ingredient-1', 'https://signed.test/one?grant=1']]),
      );
      await service.getPublisher('TWITTER')?.publish(
        context([
          {
            altText: 'A red bicycle',
            id: 'ingredient-1',
            mediaUrl: 'http://169.254.169.254/metadata',
          },
        ]),
      );
      expect(twitter.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          post: expect.objectContaining({
            ingredients: [
              {
                altText: 'A red bicycle',
                id: 'ingredient-1',
                mediaUrl: 'https://signed.test/one?grant=1',
              },
            ],
          }),
        }),
      );
    });

    it("issues a post's cover image inside the organization and hands the publisher its URL", async () => {
      issuePostPublish.mockResolvedValue(
        new Map([
          ['ingredient-1', 'https://signed.test/video?grant=1'],
          ['cover-1', 'https://signed.test/cover?grant=2'],
        ]),
      );
      const withCover = {
        ...context(['ingredient-1']),
        settings: { coverImageId: 'cover-1' },
      } as PublishContext;
      await service.getPublisher('TWITTER')?.publish(withCover);
      expect(issuePostPublish).toHaveBeenCalledWith('org-1', [
        'ingredient-1',
        'cover-1',
      ]);
      expect(twitter.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          coverImageUrl: 'https://signed.test/cover?grant=2',
        }),
      );
      expect(twitter.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          post: expect.objectContaining({
            ingredients: [
              {
                id: 'ingredient-1',
                mediaUrl: 'https://signed.test/video?grant=1',
              },
            ],
          }),
        }),
      );
    });

    it("fails the publish when the cover image is not the organization's", async () => {
      issuePostPublish.mockRejectedValue(new Error('Media not found'));
      const withForeignCover = {
        ...context(['ingredient-1']),
        settings: { coverImageId: 'foreign-cover' },
      } as PublishContext;
      await expect(
        service.getPublisher('TWITTER')?.publish(withForeignCover),
      ).rejects.toThrow('Media not found');
      expect(twitter.publish).not.toHaveBeenCalled();
    });

    it('rejects cross-organization ingredient resolution before any provider execution', async () => {
      issuePostPublish.mockRejectedValue(new Error('Media not found'));
      await expect(
        service
          .getPublisher('TWITTER')
          ?.publish(context(['foreign-ingredient'])),
      ).rejects.toThrow('Media not found');
      expect(twitter.publish).not.toHaveBeenCalled();
    });

    it('rejects a mismatched execution organization before issuing a grant', async () => {
      const mismatched = {
        ...context(['ingredient-1']),
        organizationId: 'other-org',
      };
      await expect(
        service.getPublisher('TWITTER')?.publish(mismatched),
      ).rejects.toThrow('organization does not match');
      expect(issuePostPublish).not.toHaveBeenCalled();
      expect(twitter.publish).not.toHaveBeenCalled();
    });

    it('hydrates parent and child media together without persisting signed URLs', async () => {
      issuePostPublish.mockResolvedValue(
        new Map([
          ['ingredient-1', 'https://signed.test/one?grant=1'],
          ['ingredient-2', 'https://signed.test/two?grant=1'],
        ]),
      );
      const children = [
        { id: 'child-1', ingredients: ['ingredient-1', 'ingredient-2'] },
      ];
      await service
        .getPublisher('TWITTER')
        ?.publishThreadChildren?.(
          context(['ingredient-1']),
          children,
          'parent-external',
        );
      expect(issuePostPublish).toHaveBeenCalledWith('org-1', [
        'ingredient-1',
        'ingredient-2',
      ]);
      expect(twitter.publishThreadChildren).toHaveBeenCalledWith(
        expect.any(Object),
        [
          expect.objectContaining({
            ingredients: [
              {
                id: 'ingredient-1',
                mediaUrl: 'https://signed.test/one?grant=1',
              },
              {
                id: 'ingredient-2',
                mediaUrl: 'https://signed.test/two?grant=1',
              },
            ],
          }),
        ],
        'parent-external',
      );
      expect(children[0].ingredients).toEqual(['ingredient-1', 'ingredient-2']);
    });

    it('reissues grants on a retry and refuses a missing resolver result', async () => {
      issuePostPublish
        .mockResolvedValueOnce(
          new Map([['ingredient-1', 'https://signed.test/one?grant=1']]),
        )
        .mockResolvedValueOnce(new Map());
      const publisher = service.getPublisher('TWITTER');
      await publisher?.publish(context(['ingredient-1']));
      await expect(
        publisher?.publish(context(['ingredient-1'])),
      ).rejects.toThrow('no authorized execution URL');
      expect(issuePostPublish).toHaveBeenCalledTimes(2);
      expect(twitter.publish).toHaveBeenCalledTimes(1);
    });

    it('publishes text-only content without requesting media grants', async () => {
      await service.getPublisher('TWITTER')?.publish(context([]));
      expect(issuePostPublish).not.toHaveBeenCalled();
      expect(twitter.publish).toHaveBeenCalledTimes(1);
    });

    it('preserves bound provider verification without issuing media or publishing', async () => {
      const confirmed = { success: true, externalId: 'confirmed-post' };
      const verifyPublished = vi.fn().mockResolvedValue(confirmed);
      const publisher = { ...twitter, verifyPublished };
      const wrapped = service['authorizePublisher'](
        publisher as unknown as IPublisher,
      );
      const original = context(['ingredient-1']);
      const attemptStartedAt = new Date('2026-10-03T12:00:00Z');

      await expect(
        wrapped.verifyPublished?.(original, attemptStartedAt),
      ).resolves.toBe(confirmed);
      expect(verifyPublished).toHaveBeenCalledWith(original, attemptStartedAt);
      expect(verifyPublished.mock.contexts[0]).toBe(publisher);
      expect(issuePostPublish).not.toHaveBeenCalled();
      expect(twitter.publish).not.toHaveBeenCalled();

      verifyPublished.mockResolvedValueOnce(null);
      await expect(
        wrapped.verifyPublished?.(original, attemptStartedAt),
      ).resolves.toBeNull();
      verifyPublished.mockRejectedValueOnce(new Error('Provider unavailable'));
      await expect(
        wrapped.verifyPublished?.(original, attemptStartedAt),
      ).rejects.toThrow('Provider unavailable');
    });

    it('keeps provider verification absent when the provider has no hook', () => {
      expect(service.getPublisher('TWITTER')?.verifyPublished).toBeUndefined();
    });
  });

  describe('isSupported()', () => {
    const SUPPORTED = [
      CredentialPlatform.TWITTER,
      CredentialPlatform.INSTAGRAM,
      CredentialPlatform.TIKTOK,
      CredentialPlatform.YOUTUBE,
      CredentialPlatform.FACEBOOK,
      CredentialPlatform.LINKEDIN,
      CredentialPlatform.PINTEREST,
      CredentialPlatform.REDDIT,
      CredentialPlatform.THREADS,
      CredentialPlatform.FANVUE,
      CredentialPlatform.WORDPRESS,
      CredentialPlatform.SNAPCHAT,
      CredentialPlatform.WHATSAPP,
      CredentialPlatform.MASTODON,
      CredentialPlatform.GENFEED,
      CredentialPlatform.GHOST,
      CredentialPlatform.GOOGLE_BUSINESS,
      CredentialPlatform.SHOPIFY,
      CredentialPlatform.BEEHIIV,
      CredentialPlatform.MEDIUM,
      CredentialPlatform.DEV_TO,
      CredentialPlatform.BLUESKY,
    ] as const;

    it.each(SUPPORTED)(
      'should return true for supported platform: %s',
      (platform) => {
        expect(service.isSupported(platform)).toBe(true);
      },
    );

    it('should return false for an unsupported platform', () => {
      expect(service.isSupported('NOT_A_PLATFORM' as CredentialPlatform)).toBe(
        false,
      );
    });
  });

  describe('getSupportedPlatforms()', () => {
    it('should return an array', () => {
      expect(Array.isArray(service.getSupportedPlatforms())).toBe(true);
    });

    it('should include all 25 registered platforms', () => {
      expect(service.getSupportedPlatforms()).toHaveLength(25);
    });

    it('should include TWITTER', () => {
      expect(service.getSupportedPlatforms()).toContain(
        CredentialPlatform.TWITTER,
      );
    });

    it('should include MASTODON', () => {
      expect(service.getSupportedPlatforms()).toContain(
        CredentialPlatform.MASTODON,
      );
    });

    it('should include BLUESKY', () => {
      expect(service.getSupportedPlatforms()).toContain(
        CredentialPlatform.BLUESKY,
      );
    });

    it('should include BEEHIIV', () => {
      expect(service.getSupportedPlatforms()).toContain(
        CredentialPlatform.BEEHIIV,
      );
    });

    it('should not contain unsupported platforms', () => {
      expect(service.getSupportedPlatforms()).not.toContain(
        'UNSUPPORTED_PLATFORM',
      );
    });
  });
});
