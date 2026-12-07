import { PostPlatformEditService } from '@api/collections/posts/services/post-platform-edit.service';
import type { PostsService } from '@api/collections/posts/services/posts.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { DevtoService } from '@api/services/integrations/devto/services/devto.service';
import type { DiscordWebhookService } from '@api/services/integrations/discord/services/discord-webhook.service';
import type { LinkedInPostEditService } from '@api/services/integrations/linkedin/services/linkedin-post-edit.service';
import type { MastodonService } from '@api/services/integrations/mastodon/services/mastodon.service';
import type { SlackService } from '@api/services/integrations/slack/services/slack.service';
import type { TelegramBotApiService } from '@api/services/integrations/telegram/services/telegram-bot-api.service';
import type { YoutubeService } from '@api/services/integrations/youtube/services/youtube.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { ConfigService } from '@libs/config/config.service';
import type { LoggerService } from '@libs/logger/logger.service';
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
  targetSettings: unknown;
  url: string | null;
}

/** What the network and Genfeed each hold, so a spec reads state, not calls. */
function build(
  options: {
    credentialToken?: string;
    devtoFails?: boolean;
    discordFails?: boolean;
    linkedinFails?: boolean;
    mastodonFails?: boolean;
    post?: Partial<StoredPost> | null;
    slackFails?: boolean;
    telegramFails?: boolean;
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
          targetSettings: {},
          url: 'https://mastodon.example/@a/1',
          ...options.post,
        };
  const network: {
    devto: { aiDisclosureLevel?: string; body?: string; title?: string };
    discord: string;
    linkedin: string;
    mastodon: string;
    slack: string;
    telegram: { hasMedia?: boolean; text?: string };
    youtube: { description?: string; title?: string };
  } = {
    devto: {},
    discord: 'Old text',
    linkedin: 'Old text',
    mastodon: 'Old text',
    slack: 'Old text',
    telegram: {},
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
        externalId: '-100123',
      }),
    },
    post: { findFirst: async () => stored },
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
  const service = new PostPlatformEditService(
    prisma as unknown as PrismaService,
    posts as unknown as PostsService,
    mastodon as unknown as MastodonService,
    devto as unknown as DevtoService,
    linkedin as unknown as LinkedInPostEditService,
    youtube as unknown as YoutubeService,
    slack as unknown as SlackService,
    telegram as unknown as TelegramBotApiService,
    discord as unknown as DiscordWebhookService,
    { get: () => 'bot-token' } as unknown as ConfigService,
    { error: () => undefined } as unknown as LoggerService,
  );
  return { asked, genfeed, network, service };
}

const params = { organizationId: 'org-1', postId: 'post-1' };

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

      await service.editPost({
        ...params,
        description: '<p>New description</p>',
        label: 'New title',
      });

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

      await service.editPost({ ...params, description: '<p>Changed</p>' });

      expect(network.youtube.title).toBe('Genfeed.ai Video');
    });

    it('changes nothing in Genfeed when YouTube refuses', async () => {
      const { genfeed, network, service } = build({
        post: video,
        youtubeFails: true,
      });

      await expect(
        service.editPost({ ...params, label: 'New title' }),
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
});
