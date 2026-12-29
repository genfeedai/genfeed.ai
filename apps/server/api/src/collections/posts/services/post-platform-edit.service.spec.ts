import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { ChatMessageEditService } from '@api/collections/posts/services/chat-message-edit.service';
import { PostPlatformEditService } from '@api/collections/posts/services/post-platform-edit.service';
import type { PostsService } from '@api/collections/posts/services/posts.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { YoutubeMemberApprovalRequiredException } from '@api/publish-approvals/youtube-member-approval';
import type { BeehiivService } from '@api/services/integrations/beehiiv/services/beehiiv.service';
import type { DevtoService } from '@api/services/integrations/devto/services/devto.service';
import type { DiscordWebhookService } from '@api/services/integrations/discord/services/discord-webhook.service';
import type { FacebookService } from '@api/services/integrations/facebook/services/facebook.service';
import type { GhostService } from '@api/services/integrations/ghost/services/ghost.service';
import type { GoogleBusinessService } from '@api/services/integrations/google-business/services/google-business.service';
import type { LinkedInPostEditService } from '@api/services/integrations/linkedin/services/linkedin-post-edit.service';
import type { MastodonService } from '@api/services/integrations/mastodon/services/mastodon.service';
import type { RedditPostEditService } from '@api/services/integrations/reddit/services/reddit-post-edit.service';
import type { ShopifyService } from '@api/services/integrations/shopify/services/shopify.service';
import type { SlackService } from '@api/services/integrations/slack/services/slack.service';
import type { TelegramBotApiService } from '@api/services/integrations/telegram/services/telegram-bot-api.service';
import type { WordpressService } from '@api/services/integrations/wordpress/services/wordpress.service';
import type { YoutubeService } from '@api/services/integrations/youtube/services/youtube.service';
import { ActionOrigin } from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: {
    decrypt: (value: string) =>
      value.startsWith('enc:') ? value.slice(4) : `plain:${value}`,
  },
}));

interface StoredPost {
  _count: { ingredientLinks: number };
  brandId: string;
  credentialId: string | null;
  description: string;
  externalId: string | null;
  id: string;
  label: string | null;
  platform: string | null;
  publicationDate: Date | null;
  publishedAt: Date | null;
  targetExecutionState: string | null;
  targetSettings: unknown;
  url: string | null;
}

/** What the network and Genfeed each hold, so a spec reads state, not calls. */
function build(
  options: {
    beehiivFails?: boolean;
    credentialToken?: string;
    devtoFails?: boolean;
    discordFails?: boolean;
    facebookFails?: boolean;
    ghostFails?: boolean;
    googleBusinessFails?: boolean;
    linkedinFails?: boolean;
    mastodonFails?: boolean;
    post?: Partial<StoredPost> | null;
    redditFails?: boolean;
    shopifyFails?: boolean;
    slackFails?: boolean;
    telegramFails?: boolean;
    wordpressFails?: boolean;
    youtubeFails?: boolean;
  } = {},
) {
  const stored: StoredPost | null =
    options.post === null
      ? null
      : {
          _count: { ingredientLinks: 0 },
          brandId: 'brand-1',
          credentialId: 'cred-1',
          description: '<p>Old text</p>',
          externalId: 'status-1',
          id: 'post-1',
          label: null,
          platform: 'mastodon',
          publicationDate: null,
          publishedAt: new Date('2026-12-01T09:00:00.000Z'),
          targetExecutionState: 'published',
          targetSettings: {},
          url: 'https://mastodon.example/@a/1',
          ...options.post,
        };
  const network: {
    beehiiv: { content?: string; title?: string };
    devto: { aiDisclosureLevel?: string; body?: string; title?: string };
    discord: string;
    facebook: string;
    ghost: { html?: string; title?: string };
    googleBusiness: string;
    linkedin: string;
    mastodon: string;
    reddit: string;
    shopify: { bodyHtml?: string; title?: string };
    slack: string;
    telegram: { hasMedia?: boolean; text?: string };
    wordpress: { content?: string; status?: string; title?: string };
    youtube: { description?: string; title?: string };
  } = {
    beehiiv: {},
    devto: {},
    discord: 'Old text',
    facebook: 'Old text',
    ghost: {},
    googleBusiness: 'Old text',
    linkedin: 'Old text',
    mastodon: 'Old text',
    reddit: 'Old text',
    shopify: {},
    slack: 'Old text',
    telegram: {},
    wordpress: {},
    youtube: {},
  };
  const asked: string[] = [];
  const genfeed: { description: string; label: string | null } = {
    description: stored?.description ?? '',
    label: stored?.label ?? null,
  };
  const prisma = {
    credential: {
      findFirst: async () => ({
        accessToken: options.credentialToken ?? 'secret',
        description: 'https://mastodon.example',
        externalHandle: 'shop.example',
        externalId: '-100123',
      }),
    },
    post: {
      findFirst: async (args?: { where?: { brandId?: string } }) => {
        if (
          stored &&
          args?.where?.brandId &&
          args.where.brandId !== stored.brandId
        ) {
          return null;
        }
        return stored;
      },
    },
  };
  const mastodon = {
    editStatus: async (
      instanceUrl: string,
      accessToken: string,
      statusId: string,
      status: string,
    ) => {
      asked.push(`${instanceUrl}|${accessToken}|${statusId}`);
      if (options.mastodonFails) throw new Error('401');
      network.mastodon = status;
      return {};
    },
  };
  const devto = {
    updateArticle: async (
      _apiKey: string,
      articleId: number,
      input: {
        aiDisclosureLevel?: string;
        bodyMarkdown?: string;
        title?: string;
      },
    ) => {
      asked.push(`devto|${articleId}`);
      if (options.devtoFails) throw new Error('422');
      network.devto = {
        aiDisclosureLevel: input.aiDisclosureLevel,
        body: input.bodyMarkdown,
        title: input.title,
      };
      return {};
    },
  };
  const facebook = {
    updatePostMessage: async (
      _organizationId: string,
      brandId: string,
      postId: string,
      message: string,
      credentialId: string,
    ) => {
      asked.push(`facebook|${brandId}|${postId}|${credentialId}`);
      if (options.facebookFails) throw new Error('(#200) Permissions error');
      network.facebook = message;
    },
  };
  const linkedin = {
    updatePostText: async (
      _organizationId: string,
      _brandId: string,
      postUrn: string,
      text: string,
      credentialId: string,
    ) => {
      asked.push(`linkedin|${postUrn}|${credentialId}`);
      if (options.linkedinFails) throw new Error('403');
      network.linkedin = text;
    },
  };
  const youtube = {
    updateVideoText: async (
      _organizationId: string,
      _brandId: string,
      videoId: string,
      changes: { description: string; title: string },
      credentialId: string,
    ) => {
      asked.push(`youtube|${videoId}|${credentialId}`);
      if (options.youtubeFails) throw new Error('403');
      network.youtube = changes;
    },
  };
  const ghost = {
    getCredentialApiKey: async () => ({
      apiKey: 'ghost-key',
      ghostUrl: 'https://blog.example',
    }),
    updatePost: async (
      ghostUrl: string,
      apiKey: string,
      postId: string,
      changes: { html: string; title: string },
    ) => {
      asked.push(`ghost|${ghostUrl}|${apiKey}|${postId}`);
      if (options.ghostFails) throw new Error('409');
      network.ghost = changes;
    },
  };
  const googleBusiness = {
    refreshToken: async () => ({ id: 'cred-1' }),
    updateLocalPostSummary: async (
      _credential: unknown,
      postName: string,
      summary: string,
    ) => {
      asked.push(`google|${postName}`);
      if (options.googleBusinessFails) throw new Error('400');
      network.googleBusiness = summary;
    },
  };
  const shopify = {
    updateProduct: async (
      shop: string,
      token: string,
      productId: string,
      changes: { bodyHtml?: string; title?: string },
    ) => {
      asked.push(`shopify|${shop}|${token}|${productId}`);
      // The service returns null when Shopify answers with user errors.
      if (options.shopifyFails) return null;
      network.shopify = changes;
      return { id: productId };
    },
  };
  const reddit = {
    updateSelfText: async (
      _organizationId: string,
      _brandId: string,
      postId: string,
      text: string,
      credentialId?: string,
    ) => {
      asked.push(`reddit|${postId}|${credentialId}`);
      if (options.redditFails) throw new Error('403');
      network.reddit = text;
    },
  };
  const slack = {
    updateMessage: async (
      token: string,
      input: { channelId: string; text: string; ts: string },
    ) => {
      asked.push(`slack|${token}|${input.channelId}|${input.ts}`);
      if (options.slackFails) throw new Error('cant_update_message');
      network.slack = input.text;
    },
  };
  const telegram = {
    edit: async (
      token: string,
      input: {
        chatId: string;
        hasMedia: boolean;
        messageId: string;
        text: string;
      },
    ) => {
      asked.push(`telegram|${token}|${input.chatId}|${input.messageId}`);
      if (options.telegramFails) throw new Error('400');
      network.telegram = { hasMedia: input.hasMedia, text: input.text };
    },
  };
  const discord = {
    edit: async (webhookPath: string, messageId: string, content: string) => {
      asked.push(`discord|${webhookPath}|${messageId}`);
      if (options.discordFails) throw new Error('404');
      network.discord = content;
    },
  };
  const wordpress = {
    updatePost: async (
      token: string,
      siteId: string,
      postId: string,
      changes: { content: string; status: string; title: string },
    ) => {
      asked.push(`wordpress|${token}|${siteId}|${postId}`);
      if (options.wordpressFails) throw new Error('403');
      network.wordpress = changes;
    },
  };
  const beehiiv = {
    getDecryptedApiKey: async () => ({
      apiKey: 'key',
      publicationId: 'pub-1',
    }),
    updatePost: async (
      apiKey: string,
      publicationId: string,
      postId: string,
      changes: { contentHtml: string; title: string },
    ) => {
      asked.push(`beehiiv|${apiKey}|${publicationId}|${postId}`);
      if (options.beehiivFails) throw new Error('403');
      network.beehiiv = { content: changes.contentHtml, title: changes.title };
    },
  };
  const posts = {
    patch: async (
      _id: string,
      patch: { description?: string; label?: string },
    ) => {
      if (patch.description !== undefined) {
        genfeed.description = patch.description;
      }
      if (patch.label !== undefined) {
        genfeed.label = patch.label;
      }
    },
  };
  const chatMessageEdit = new ChatMessageEditService(
    asPrismaService(prisma),
    slack as unknown as SlackService,
    telegram as unknown as TelegramBotApiService,
    discord as unknown as DiscordWebhookService,
    asConfigService({ get: () => 'bot-token' }),
  );
  const service = new PostPlatformEditService(
    asPrismaService(prisma),
    posts as unknown as PostsService,
    mastodon as unknown as MastodonService,
    devto as unknown as DevtoService,
    facebook as unknown as FacebookService,
    linkedin as unknown as LinkedInPostEditService,
    youtube as unknown as YoutubeService,
    reddit as unknown as RedditPostEditService,
    ghost as unknown as GhostService,
    googleBusiness as unknown as GoogleBusinessService,
    shopify as unknown as ShopifyService,
    wordpress as unknown as WordpressService,
    beehiiv as unknown as BeehiivService,
    chatMessageEdit,
    createMockLogger(),
  );
  return { asked, genfeed, network, service };
}

const params = { organizationId: 'org-1', postId: 'post-1' };

const asMember = <T>(work: () => T): T =>
  runWithActionOrigin({ origin: ActionOrigin.UI }, work);

describe('PostPlatformEditService', () => {
  it('edits the Mastodon status with the account it was published from, then stores the text', async () => {
    const { asked, genfeed, network, service } = build();

    const result = await service.editPost({
      ...params,
      description: '<p>New text</p>',
    });

    expect(asked).toEqual(['https://mastodon.example|plain:secret|status-1']);
    expect(network.mastodon).toBe('New text');
    expect(genfeed.description).toBe('<p>New text</p>');
    expect(result).toMatchObject({
      description: '<p>New text</p>',
      draftUrl: null,
      editedOnPlatform: true,
      platform: 'mastodon',
      postId: 'post-1',
      publishedUrl: 'https://mastodon.example/@a/1',
    });
  });

  it('changes nothing in Genfeed when the network refuses', async () => {
    const { genfeed, network, service } = build({ mastodonFails: true });

    await expect(
      service.editPost({ ...params, description: 'New text' }),
    ).rejects.toBeInstanceOf(BadGatewayException);

    expect(network.mastodon).toBe('Old text');
    expect(genfeed.description).toBe('<p>Old text</p>');
  });

  it('refuses a network that offers no edit call, before anything changes', async () => {
    const { genfeed, service } = build({ post: { platform: 'twitter' } });

    await expect(
      service.editPost({ ...params, description: 'New text' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(genfeed.description).toBe('<p>Old text</p>');
  });

  it('refuses a post that is not on a network yet', async () => {
    const { service } = build({ post: { externalId: null } });

    await expect(
      service.editPost({ ...params, description: 'New text' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses text that is empty once the markup is gone', async () => {
    const { network, service } = build();

    await expect(
      service.editPost({ ...params, description: '<p>  </p>' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(network.mastodon).toBe('Old text');
  });

  it('refuses text past the network limit', async () => {
    const { network, service } = build();

    await expect(
      service.editPost({ ...params, description: 'x'.repeat(5000) }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(network.mastodon).toBe('Old text');
  });

  it('answers not found for a post outside the organization', async () => {
    const { service } = build({ post: null });

    await expect(
      service.editPost({ ...params, description: 'New text' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  describe('Dev.to', () => {
    const article = {
      description: '<p>Intro</p>',
      externalId: '4242',
      label: 'Old title',
      platform: 'devto',
      targetSettings: { aiDisclosureLevel: 'some_ai' },
    };

    it('updates title, Markdown body and AI disclosure on the article, then stores them', async () => {
      const { asked, genfeed, network, service } = build({ post: article });

      await service.editPost({
        ...params,
        description: '<p>Fixed body</p>',
        label: 'New title',
      });

      expect(asked).toEqual(['devto|4242']);
      expect(network.devto).toEqual({
        aiDisclosureLevel: 'some_ai',
        body: 'Fixed body',
        title: 'New title',
      });
      expect(genfeed.description).toBe('<p>Fixed body</p>');
      expect(genfeed.label).toBe('New title');
    });

    it('edits an article dev.to still holds as a draft, and returns its link as a draft link', async () => {
      const { network, service } = build({
        post: {
          ...article,
          publishedAt: null,
          url: 'https://dev.to/a/a-title-temp-slug-1',
        },
      });

      const result = await service.editPost({ ...params, label: 'New title' });

      expect(network.devto.title).toBe('New title');
      expect(result).toMatchObject({
        draftUrl: 'https://dev.to/a/a-title-temp-slug-1',
        editedOnPlatform: true,
        publishedUrl: null,
      });
    });

    it('changes nothing in Genfeed when dev.to refuses', async () => {
      const { genfeed, network, service } = build({
        devtoFails: true,
        post: article,
      });

      await expect(
        service.editPost({ ...params, label: 'New title' }),
      ).rejects.toBeInstanceOf(BadGatewayException);

      expect(network.devto).toEqual({});
      expect(genfeed.label).toBe('Old title');
    });
  });

  describe('LinkedIn', () => {
    const linkedinPost = {
      externalId: 'urn:li:share:99',
      platform: 'linkedin',
    };

    it('sets the commentary with the account the post was published from, then stores it', async () => {
      const { asked, genfeed, network, service } = build({
        post: linkedinPost,
      });

      await service.editPost({ ...params, description: '<p>Fixed text</p>' });

      expect(asked).toEqual(['linkedin|urn:li:share:99|cred-1']);
      expect(network.linkedin).toBe('Fixed text');
      expect(genfeed.description).toBe('<p>Fixed text</p>');
    });

    it('refuses an id that is not a LinkedIn post URN, without changing anything', async () => {
      const { genfeed, network, service } = build({
        post: { ...linkedinPost, externalId: '99' },
      });

      await expect(
        service.editPost({ ...params, description: 'Fixed text' }),
      ).rejects.toBeInstanceOf(BadGatewayException);

      expect(network.linkedin).toBe('Old text');
      expect(genfeed.description).toBe('<p>Old text</p>');
    });

    it('changes nothing in Genfeed when LinkedIn refuses', async () => {
      const { genfeed, network, service } = build({
        linkedinFails: true,
        post: linkedinPost,
      });

      await expect(
        service.editPost({ ...params, description: 'Fixed text' }),
      ).rejects.toBeInstanceOf(BadGatewayException);

      expect(network.linkedin).toBe('Old text');
      expect(genfeed.description).toBe('<p>Old text</p>');
    });
  });

  describe('YouTube', () => {
    const video = {
      description: '<p>About the video</p>',
      externalId: 'vid-1',
      label: 'Old title',
      platform: 'youtube',
    };

    it('updates title and description on the video, then stores them', async () => {
      const { asked, genfeed, network, service } = build({ post: video });

      await asMember(() =>
        service.editPost({
          ...params,
          description: '<p>New description</p>',
          label: 'New title',
        }),
      );

      expect(asked).toEqual(['youtube|vid-1|cred-1']);
      expect(network.youtube).toEqual({
        description: 'New description',
        title: 'New title',
      });
      expect(genfeed.label).toBe('New title');
      expect(genfeed.description).toBe('<p>New description</p>');
    });

    it('keeps the default upload title when the post has none', async () => {
      const { network, service } = build({
        post: { ...video, label: null },
      });

      await asMember(() =>
        service.editPost({ ...params, description: '<p>Changed</p>' }),
      );

      expect(network.youtube.title).toBe('Genfeed.ai Video');
    });

    it('never edits the video for an agent turn no member approved', async () => {
      const { asked, genfeed, service } = build({ post: video });

      await expect(
        runWithActionOrigin({ origin: ActionOrigin.AGENT }, () =>
          service.editPost({ ...params, label: 'New title' }),
        ),
      ).rejects.toBeInstanceOf(YoutubeMemberApprovalRequiredException);

      expect(asked).toEqual([]);
      expect(genfeed.label).toBe('Old title');
    });

    it.each(OUTSIDE_CALLERS)(
      'keeps the video in the Genfeed app for %s',
      async (_name, origin) => {
        const { asked, genfeed, network, service } = build({ post: video });

        await expect(
          runWithActionOrigin(origin, () =>
            service.editPost({ ...params, label: 'New title' }),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);

        expect(asked).toEqual([]);
        expect(network.youtube).toEqual({});
        expect(genfeed.label).toBe('Old title');
      },
    );

    it('refuses an MCP call even when its card was approved', async () => {
      const { asked, service } = build({ post: video });

      await expect(
        runWithActionOrigin(
          { origin: ActionOrigin.MCP, youtubeApprovalId: 'mcp-approval-1' },
          () => service.editPost({ ...params, label: 'New title' }),
        ),
      ).rejects.toBeInstanceOf(YoutubeAppOnlyException);

      expect(asked).toEqual([]);
    });

    it('still edits the video for a member in the web UI', async () => {
      const { genfeed, service } = build({ post: video });

      await runWithActionOrigin(IN_APP_CALLERS[0][1], () =>
        service.editPost({ ...params, label: 'New title' }),
      );

      expect(genfeed.label).toBe('New title');
    });

    it('leaves an agent turn started in the app to the member approval rule', async () => {
      const { service } = build({ post: video });

      await expect(
        runWithActionOrigin(IN_APP_CALLERS[1][1], () =>
          service.editPost({ ...params, label: 'New title' }),
        ),
      ).rejects.toBeInstanceOf(YoutubeMemberApprovalRequiredException);
    });

    it('changes nothing in Genfeed when YouTube refuses', async () => {
      const { genfeed, network, service } = build({
        post: video,
        youtubeFails: true,
      });

      await expect(
        asMember(() => service.editPost({ ...params, label: 'New title' })),
      ).rejects.toBeInstanceOf(BadGatewayException);

      expect(network.youtube).toEqual({});
      expect(genfeed.label).toBe('Old title');
    });
  });

  describe('Slack', () => {
    const message = {
      externalId: '1700000000.000100',
      platform: 'slack',
      targetSettings: { channelId: 'C123' },
    };

    it('updates the message in its channel with the workspace token, escaping markup', async () => {
      const { asked, genfeed, network, service } = build({ post: message });

      await service.editPost({ ...params, description: '<p>Fish & chips</p>' });

      expect(asked).toEqual(['slack|plain:secret|C123|1700000000.000100']);
      expect(network.slack).toBe('Fish &amp; chips');
      expect(genfeed.description).toBe('<p>Fish & chips</p>');
    });

    it('changes nothing in Genfeed when Slack refuses', async () => {
      const { genfeed, network, service } = build({
        post: message,
        slackFails: true,
      });

      await expect(
        service.editPost({ ...params, description: 'Fixed' }),
      ).rejects.toBeInstanceOf(BadGatewayException);

      expect(network.slack).toBe('Old text');
      expect(genfeed.description).toBe('<p>Old text</p>');
    });

    it('refuses a post with no stored channel, without calling Slack', async () => {
      const { asked, service } = build({
        post: { ...message, targetSettings: {} },
      });

      await expect(
        service.editPost({ ...params, description: 'Fixed' }),
      ).rejects.toBeInstanceOf(BadGatewayException);

      expect(asked).toEqual([]);
    });
  });

  describe('Ghost', () => {
    const article = {
      externalId: 'ghost-1',
      label: 'Old title',
      platform: 'ghost',
    };

    it('edits title and body on the connected site, then stores both', async () => {
      const { asked, genfeed, network, service } = build({ post: article });

      await service.editPost({
        ...params,
        description: '<p>New body</p>',
        label: 'New title',
      });

      expect(asked).toEqual(['ghost|https://blog.example|ghost-key|ghost-1']);
      expect(network.ghost).toEqual({
        html: '<p>New body</p>',
        title: 'New title',
      });
      expect(genfeed.label).toBe('New title');
      expect(genfeed.description).toBe('<p>New body</p>');
    });

    it('changes nothing in Genfeed when Ghost refuses', async () => {
      const { genfeed, network, service } = build({
        ghostFails: true,
        post: article,
      });

      await expect(
        service.editPost({ ...params, description: 'Fixed' }),
      ).rejects.toBeInstanceOf(BadGatewayException);

      expect(network.ghost).toEqual({});
      expect(genfeed.description).toBe('<p>Old text</p>');
    });
  });

  describe('Google Business Profile', () => {
    const update = {
      externalId: 'accounts/1/locations/10/localPosts/5',
      platform: 'google_business',
    };

    it('edits the text of the update and stores it, with no title', async () => {
      const { asked, genfeed, network, service } = build({ post: update });

      await service.editPost({
        ...params,
        description: '<p>New hours</p>',
        label: 'ignored',
      });

      expect(asked).toEqual(['google|accounts/1/locations/10/localPosts/5']);
      expect(network.googleBusiness).toBe('New hours');
      expect(genfeed.description).toBe('<p>New hours</p>');
      expect(genfeed.label).toBeNull();
    });

    it('changes nothing in Genfeed when Google refuses', async () => {
      const { genfeed, network, service } = build({
        googleBusinessFails: true,
        post: update,
      });

      await expect(
        service.editPost({ ...params, description: 'Fixed' }),
      ).rejects.toBeInstanceOf(BadGatewayException);

      expect(network.googleBusiness).toBe('Old text');
      expect(genfeed.description).toBe('<p>Old text</p>');
    });
  });

  describe('Shopify', () => {
    const product = {
      externalId: 'gid://shopify/Product/9',
      label: 'Old product',
      platform: 'shopify',
    };

    it('edits the product title and description with the shop token, then stores both', async () => {
      const { asked, genfeed, network, service } = build({ post: product });

      await service.editPost({
        ...params,
        description: '<p>New description</p>',
        label: 'New product',
      });

      expect(asked).toEqual([
        'shopify|shop.example|plain:secret|gid://shopify/Product/9',
      ]);
      expect(network.shopify).toEqual({
        bodyHtml: '<p>New description</p>',
        title: 'New product',
      });
      expect(genfeed.label).toBe('New product');
    });

    it('changes nothing in Genfeed when Shopify answers with errors', async () => {
      const { genfeed, network, service } = build({
        post: product,
        shopifyFails: true,
      });

      await expect(
        service.editPost({ ...params, description: 'Fixed' }),
      ).rejects.toBeInstanceOf(BadGatewayException);

      expect(network.shopify).toEqual({});
      expect(genfeed.description).toBe('<p>Old text</p>');
    });
  });

  describe('Reddit', () => {
    const submission = { externalId: 'abc123', platform: 'reddit' };

    it('edits the text post with the account it was published from, then stores the text', async () => {
      const { asked, genfeed, network, service } = build({
        post: submission,
      });

      await service.editPost({ ...params, description: '<p>New body</p>' });

      expect(asked).toEqual(['reddit|abc123|cred-1']);
      expect(network.reddit).toBe('New body');
      expect(genfeed.description).toBe('<p>New body</p>');
    });

    it('changes nothing in Genfeed when Reddit refuses, as for an account without the edit scope', async () => {
      const { genfeed, network, service } = build({
        post: submission,
        redditFails: true,
      });

      await expect(
        service.editPost({ ...params, description: 'Fixed' }),
      ).rejects.toBeInstanceOf(BadGatewayException);

      expect(network.reddit).toBe('Old text');
      expect(genfeed.description).toBe('<p>Old text</p>');
    });

    it('refuses a link post with media, without calling Reddit', async () => {
      const { asked, genfeed, service } = build({
        post: { ...submission, _count: { ingredientLinks: 1 } },
      });

      await expect(
        service.editPost({ ...params, description: 'Fixed' }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(asked).toEqual([]);
      expect(genfeed.description).toBe('<p>Old text</p>');
    });
  });

  describe('Facebook', () => {
    const pagePost = {
      _count: { ingredientLinks: 1 },
      externalId: '1001_2002',
      platform: 'facebook',
      url: 'https://www.facebook.com/1001_2002',
    };

    it('edits the text of a Page post with the account it was published from, then stores it', async () => {
      const { asked, genfeed, network, service } = build({ post: pagePost });

      const result = await service.editPost({
        ...params,
        description: '<p>Fixed text</p>',
      });

      expect(asked).toEqual(['facebook|brand-1|1001_2002|cred-1']);
      expect(network.facebook).toBe('Fixed text');
      expect(genfeed.description).toBe('<p>Fixed text</p>');
      expect(result.editedOnPlatform).toBe(true);
    });

    it('changes nothing in Genfeed when Facebook refuses', async () => {
      const { genfeed, network, service } = build({
        facebookFails: true,
        post: pagePost,
      });

      await expect(
        service.editPost({ ...params, description: 'Fixed' }),
      ).rejects.toThrow(/Facebook did not accept the edit/);

      expect(network.facebook).toBe('Old text');
      expect(genfeed.description).toBe('<p>Old text</p>');
    });

    it('says a published video cannot be edited, without calling Facebook', async () => {
      const { asked, genfeed, service } = build({
        post: { ...pagePost, externalId: '3003' },
      });

      const refused = service.editPost({ ...params, description: 'Fixed' });
      await expect(refused).rejects.toBeInstanceOf(BadRequestException);
      await expect(refused).rejects.toThrow(/text of a published video/);

      expect(asked).toEqual([]);
      expect(genfeed.description).toBe('<p>Old text</p>');
    });

    it('never edits through another account when the post has none', async () => {
      const { asked, genfeed, service } = build({
        post: { ...pagePost, credentialId: null },
      });

      await expect(
        service.editPost({ ...params, description: 'Fixed' }),
      ).rejects.toBeInstanceOf(BadGatewayException);

      expect(asked).toEqual([]);
      expect(genfeed.description).toBe('<p>Old text</p>');
    });
  });

  describe('Telegram', () => {
    const message = {
      externalId: '77',
      platform: 'telegram',
    };

    it('edits the text of a text message in the connected group', async () => {
      const { asked, network, service } = build({ post: message });

      await service.editPost({ ...params, description: '<p>a < b</p>' });

      expect(asked).toEqual(['telegram|bot-token|-100123|77']);
      expect(network.telegram).toEqual({ hasMedia: false, text: 'a &lt; b' });
    });

    it('edits the caption when the message carries media', async () => {
      const { network, service } = build({
        post: { ...message, _count: { ingredientLinks: 1 } },
      });

      await service.editPost({ ...params, description: '<p>New caption</p>' });

      expect(network.telegram).toEqual({
        hasMedia: true,
        text: 'New caption',
      });
    });

    it('changes nothing in Genfeed when Telegram refuses', async () => {
      const { genfeed, service } = build({
        post: message,
        telegramFails: true,
      });

      await expect(
        service.editPost({ ...params, description: 'Fixed' }),
      ).rejects.toBeInstanceOf(BadGatewayException);

      expect(genfeed.description).toBe('<p>Old text</p>');
    });
  });

  describe('Discord', () => {
    const message = { externalId: '9001', platform: 'discord' };

    it('edits the message through the webhook it was posted with', async () => {
      const { asked, genfeed, network, service } = build({
        credentialToken: 'enc:123/abc-DEF',
        post: message,
      });

      await service.editPost({ ...params, description: '<p>Fixed</p>' });

      expect(asked).toEqual(['discord|123/abc-DEF|9001']);
      expect(network.discord).toBe('Fixed');
      expect(genfeed.description).toBe('<p>Fixed</p>');
    });

    it('refuses a credential that holds no channel webhook, without calling Discord', async () => {
      const { asked, service } = build({ post: message });

      await expect(
        service.editPost({ ...params, description: 'Fixed' }),
      ).rejects.toBeInstanceOf(BadGatewayException);

      expect(asked).toEqual([]);
    });

    it('changes nothing in Genfeed when Discord refuses', async () => {
      const { genfeed, service } = build({
        credentialToken: 'enc:123/abc-DEF',
        discordFails: true,
        post: message,
      });

      await expect(
        service.editPost({ ...params, description: 'Fixed' }),
      ).rejects.toBeInstanceOf(BadGatewayException);

      expect(genfeed.description).toBe('<p>Old text</p>');
    });
  });

  describe('WordPress', () => {
    const article = {
      description: '<p>Intro</p>',
      externalId: '42',
      label: 'Old title',
      platform: 'wordpress',
    };

    it('edits the post on the site stored on the credential, keeping it published', async () => {
      const { asked, genfeed, network, service } = build({ post: article });

      await service.editPost({
        ...params,
        description: '<p>Fixed</p>',
        label: 'New title',
      });

      expect(asked).toEqual(['wordpress|plain:secret|-100123|42']);
      expect(network.wordpress).toEqual({
        content: '<p>Fixed</p>',
        status: 'publish',
        title: 'New title',
      });
      expect(genfeed.label).toBe('New title');
    });

    it('keeps a post that was left as a draft on WordPress a draft', async () => {
      const { network, service } = build({
        post: { ...article, publishedAt: null },
      });

      await service.editPost({ ...params, description: '<p>Fixed</p>' });

      expect(network.wordpress.status).toBe('draft');
    });

    it('changes nothing in Genfeed when WordPress refuses', async () => {
      const { genfeed, service } = build({
        post: article,
        wordpressFails: true,
      });

      await expect(
        service.editPost({ ...params, label: 'New title' }),
      ).rejects.toBeInstanceOf(BadGatewayException);

      expect(genfeed.label).toBe('Old title');
    });
  });

  describe('Beehiiv', () => {
    const newsletter = {
      description: '<p>Issue</p>',
      externalId: 'post_1',
      label: 'Old title',
      platform: 'beehiiv',
    };

    it('edits the title and HTML body of the newsletter post', async () => {
      const { asked, genfeed, network, service } = build({ post: newsletter });

      await service.editPost({
        ...params,
        description: '<p>Fixed issue</p>',
        label: 'New title',
      });

      expect(asked).toEqual(['beehiiv|key|pub-1|post_1']);
      expect(network.beehiiv).toEqual({
        content: '<p>Fixed issue</p>',
        title: 'New title',
      });
      expect(genfeed.description).toBe('<p>Fixed issue</p>');
    });

    it('changes nothing in Genfeed when Beehiiv refuses', async () => {
      const { genfeed, service } = build({
        beehiivFails: true,
        post: newsletter,
      });

      await expect(
        service.editPost({ ...params, label: 'New title' }),
      ).rejects.toBeInstanceOf(BadGatewayException);

      expect(genfeed.label).toBe('Old title');
    });
  });

  describe('localOnly sync (Genfeed copy only)', () => {
    it('updates Genfeed’s stored copy of an X post without calling any network API', async () => {
      const { asked, genfeed, service } = build({
        post: {
          description: 'Old tweet text',
          externalId: '123456789',
          platform: 'twitter',
          url: 'https://x.com/a/status/123456789',
        },
      });

      const result = await service.editPost({
        ...params,
        description: 'Updated tweet text',
        localOnly: true,
      });

      expect(asked).toEqual([]);
      expect(genfeed.description).toBe('Updated tweet text');
      expect(result).toEqual({
        description: 'Updated tweet text',
        draftUrl: null,
        editedOnPlatform: false,
        label: null,
        platform: 'twitter',
        postId: 'post-1',
        publishedUrl: 'https://x.com/a/status/123456789',
      });
    });

    it('updates Genfeed’s stored copy of a LinkedIn post without re-editing on LinkedIn', async () => {
      const { asked, genfeed, network, service } = build({
        post: {
          description: '<p>Old LinkedIn text</p>',
          externalId: 'urn:li:ugcPost:12345',
          platform: 'linkedin',
          url: 'https://www.linkedin.com/feed/update/urn:li:ugcPost:12345',
        },
      });

      const result = await service.editPost({
        ...params,
        description: 'Updated LinkedIn text',
        label: 'Updated title',
        localOnly: true,
      });

      expect(asked).toEqual([]);
      expect(network.linkedin).toBe('Old text');
      expect(genfeed.description).toBe('Updated LinkedIn text');
      expect(genfeed.label).toBe('Updated title');
      expect(result.editedOnPlatform).toBe(false);
    });

    it('still refuses an unpublished post, empty text, or another brand when localOnly is true', async () => {
      const unpublished = build({
        post: { externalId: null, platform: 'twitter' },
      });
      await expect(
        unpublished.service.editPost({
          ...params,
          description: 'Updated',
          localOnly: true,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      const empty = build({ post: { platform: 'twitter' } });
      await expect(
        empty.service.editPost({
          ...params,
          description: '<p>  </p>',
          localOnly: true,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      const wrongBrand = build({
        post: { brandId: 'brand-1', platform: 'twitter' },
      });
      await expect(
        wrongBrand.service.editPost({
          ...params,
          brandId: 'brand-other',
          description: 'Updated',
          localOnly: true,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(wrongBrand.genfeed.description).toBe('<p>Old text</p>');
    });
  });
});
