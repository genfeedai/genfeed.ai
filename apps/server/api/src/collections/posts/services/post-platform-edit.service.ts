import { PostsService } from '@api/collections/posts/services/posts.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { escapeChatMarkup } from '@api/services/integrations/_shared/chat-markup-escape.util';
import { BeehiivService } from '@api/services/integrations/beehiiv/services/beehiiv.service';
import { DevtoService } from '@api/services/integrations/devto/services/devto.service';
import { DiscordWebhookService } from '@api/services/integrations/discord/services/discord-webhook.service';
import { GhostService } from '@api/services/integrations/ghost/services/ghost.service';
import { GoogleBusinessService } from '@api/services/integrations/google-business/services/google-business.service';
import { LinkedInPostEditService } from '@api/services/integrations/linkedin/services/linkedin-post-edit.service';
import { MastodonService } from '@api/services/integrations/mastodon/services/mastodon.service';
import {
  htmlToDevtoMarkdown,
  readDevtoAiDisclosureLevel,
} from '@api/services/integrations/publishers/devto-html-to-markdown.util';
import { RedditPostEditService } from '@api/services/integrations/reddit/services/reddit-post-edit.service';
import { ShopifyService } from '@api/services/integrations/shopify/services/shopify.service';
import { SlackService } from '@api/services/integrations/slack/services/slack.service';
import { TelegramBotApiService } from '@api/services/integrations/telegram/services/telegram-bot-api.service';
import { WordpressService } from '@api/services/integrations/wordpress/services/wordpress.service';
import { YoutubeService } from '@api/services/integrations/youtube/services/youtube.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { htmlToText } from '@api/shared/utils/html-to-text/html-to-text.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { CredentialPlatform } from '@genfeedai/contracts';
import {
  getChannelCapability,
  measurePlatformText,
  resolveChannelTargetSettings,
} from '@genfeedai/contracts/api-types/contracts';
import { readChannelSettingString } from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import { getPostEditCapability } from '@genfeedai/contracts/constants';
import type { PostPlatformEditResult } from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import {
  BadGatewayException,
  BadRequestException,
  Injectable,
} from '@nestjs/common';

export interface PostEditParams {
  /** The new body. Omitted keeps the stored one. */
  description?: string;
  /** The new title, on networks that keep one. Omitted keeps the stored one. */
  label?: string;
  organizationId: string;
  postId: string;
}

/** The content a network edit sends, already merged with what is stored. */
interface PostEditContent {
  description: string;
  label: string | null;
}

interface PostForPlatformEdit extends PostEditContent {
  brandId: string;
  credentialId: string | null;
  externalId: string | null;
  /** The message carries a photo or video, so its text is a caption. */
  hasMedia: boolean;
  id: string;
  platform: string | null;
  /** Set once Genfeed published the post; a provider draft has none. */
  publishedAt: Date | null;
  targetSettings: unknown;
  url: string | null;
}

const PLATFORM_LABELS: Record<string, string> = {
  [CredentialPlatform.BEEHIIV]: 'Beehiiv',
  [CredentialPlatform.DEV_TO]: 'Dev.to',
  [CredentialPlatform.DISCORD]: 'Discord',
  [CredentialPlatform.GHOST]: 'Ghost',
  [CredentialPlatform.GOOGLE_BUSINESS]: 'Google Business Profile',
  [CredentialPlatform.LINKEDIN]: 'LinkedIn',
  [CredentialPlatform.MASTODON]: 'Mastodon',
  [CredentialPlatform.REDDIT]: 'Reddit',
  [CredentialPlatform.SHOPIFY]: 'Shopify',
  [CredentialPlatform.SLACK]: 'Slack',
  [CredentialPlatform.TELEGRAM]: 'Telegram',
  [CredentialPlatform.WORDPRESS]: 'WordPress',
  [CredentialPlatform.YOUTUBE]: 'YouTube',
};

/** `<webhook id>/<webhook token>`, as stored when a channel is connected. */
const DISCORD_WEBHOOK_PATH_PATTERN = /^\d+\/[\w-]+$/;

/** The title an upload gets when the post has none; an edit keeps using it. */
const YOUTUBE_DEFAULT_VIDEO_TITLE = 'Genfeed.ai Video';

/**
 * Edits a published post on its social network, with the account the post was
 * published from, and stores the same text in Genfeed only once the network
 * confirmed it. Only platforms in `PLATFORMS_WITH_POST_EDIT` are wired; for any
 * other the call is refused before anything changes, so a caller never
 * believes a network copy changed when it did not.
 */
@Traced()
@Injectable()
export class PostPlatformEditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly postsService: PostsService,
    private readonly mastodonService: MastodonService,
    private readonly devtoService: DevtoService,
    private readonly linkedInPostEditService: LinkedInPostEditService,
    private readonly youtubeService: YoutubeService,
    private readonly redditPostEditService: RedditPostEditService,
    private readonly ghostService: GhostService,
    private readonly googleBusinessService: GoogleBusinessService,
    private readonly shopifyService: ShopifyService,
    private readonly slackService: SlackService,
    private readonly telegramBotApi: TelegramBotApiService,
    private readonly discordWebhook: DiscordWebhookService,
    private readonly wordpressService: WordpressService,
    private readonly beehiivService: BeehiivService,
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {}

  async editPost(params: PostEditParams): Promise<PostPlatformEditResult> {
    const { organizationId, postId } = params;
    const post = await this.prisma.post.findFirst({
      select: {
        _count: { select: { ingredientLinks: true } },
        brandId: true,
        credentialId: true,
        description: true,
        externalId: true,
        id: true,
        label: true,
        platform: true,
        publishedAt: true,
        targetSettings: true,
        url: true,
      },
      where: scopedWhere(organizationId, { id: postId }),
    });
    if (!post) {
      throw new NotFoundException('Post', postId);
    }
    if (!post.externalId) {
      throw new BadRequestException(
        'This post is not published on a network yet. Edit it normally; there is no network copy to change.',
      );
    }

    const capability = getPostEditCapability(post.platform);
    if (!capability) {
      throw new BadRequestException(
        `Editing a published post on ${post.platform ?? 'this network'} is not supported: the network offers no edit call. Edit it in the network app, or delete and publish again.`,
      );
    }

    // A Reddit post with media is a link post, and the description sits in a
    // comment Genfeed does not keep the id of: there is no text body to change.
    if (
      String(post.platform).toLowerCase() === CredentialPlatform.REDDIT &&
      post._count.ingredientLinks > 0
    ) {
      throw new BadRequestException(
        'A Reddit post with an image or video is a link post, so there is no text to change. Edit it in Reddit, or delete and publish again.',
      );
    }

    const content: PostEditContent = {
      description: params.description ?? post.description,
      label: capability.title
        ? (params.label ?? post.label)
        : (post.label ?? null),
    };
    if (!htmlToText(content.description).trim()) {
      throw new BadRequestException('The post needs some text.');
    }
    this.assertFitsCaption(post.platform, content.description);

    // The network copy changes first: when the provider refuses, this throws
    // and Genfeed still holds what the network shows.
    await this.editOnPlatform(organizationId, {
      ...post,
      ...content,
      hasMedia: post._count.ingredientLinks > 0,
    });

    const patch: { description?: string; label?: string } = {};
    if (content.description !== post.description) {
      patch.description = content.description;
    }
    if (capability.title && content.label && content.label !== post.label) {
      patch.label = content.label;
    }
    if (Object.keys(patch).length > 0) {
      await this.postsService.patch(post.id, patch, []);
    }

    return {
      description: content.description,
      label: content.label,
      platform: String(post.platform),
      postId: post.id,
      publishedUrl: post.url,
    };
  }

  private assertFitsCaption(
    platform: string | null,
    description: string,
  ): void {
    const capability = platform ? getChannelCapability(platform) : null;
    if (!capability || !platform) return;
    const length = measurePlatformText(htmlToText(description), platform);
    if (length > capability.caption.maxLength) {
      throw new BadRequestException(
        `The text is ${length} characters; ${capability.label} allows ${capability.caption.maxLength}.`,
      );
    }
  }

  private async editOnPlatform(
    organizationId: string,
    post: PostForPlatformEdit,
  ): Promise<void> {
    const platform = String(post.platform).toLowerCase();
    const label = PLATFORM_LABELS[platform] ?? platform;
    try {
      switch (platform) {
        case CredentialPlatform.BEEHIIV:
          await this.editBeehiivPost(organizationId, post);
          return;
        case CredentialPlatform.DEV_TO:
          await this.editDevtoArticle(organizationId, post);
          return;
        case CredentialPlatform.DISCORD:
          await this.editDiscordMessage(organizationId, post);
          return;
        case CredentialPlatform.GHOST:
          await this.editGhostPost(organizationId, post);
          return;
        case CredentialPlatform.GOOGLE_BUSINESS:
          await this.editGoogleBusinessPost(organizationId, post);
          return;
        case CredentialPlatform.LINKEDIN:
          await this.editLinkedInPost(organizationId, post);
          return;
        case CredentialPlatform.MASTODON:
          await this.editMastodonStatus(organizationId, post);
          return;
        case CredentialPlatform.REDDIT:
          await this.editRedditPost(organizationId, post);
          return;
        case CredentialPlatform.SHOPIFY:
          await this.editShopifyProduct(organizationId, post);
          return;
        case CredentialPlatform.SLACK:
          await this.editSlackMessage(organizationId, post);
          return;
        case CredentialPlatform.TELEGRAM:
          await this.editTelegramMessage(organizationId, post);
          return;
        case CredentialPlatform.WORDPRESS:
          await this.editWordpressPost(organizationId, post);
          return;
        case CredentialPlatform.YOUTUBE:
          await this.editYoutubeVideo(organizationId, post);
          return;
        default:
          throw new Error(`No edit call is wired for ${platform}`);
      }
    } catch (error: unknown) {
      this.logger.error('Platform edit failed', {
        error: error instanceof Error ? error.message : String(error),
        organizationId,
        platform,
        postId: post.id,
      });
      throw new BadGatewayException(
        `${label} did not accept the edit, so nothing was changed. Reconnect the account if it expired, then try again.`,
      );
    }
  }

  private async editMastodonStatus(
    organizationId: string,
    post: PostForPlatformEdit,
  ): Promise<void> {
    const credential = post.credentialId
      ? await this.prisma.credential.findFirst({
          select: { accessToken: true, description: true },
          where: scopedWhere(organizationId, { id: post.credentialId }),
        })
      : null;
    const settings = resolveChannelTargetSettings(
      CredentialPlatform.MASTODON,
      post.targetSettings,
    );
    const instanceUrl =
      (typeof settings.instanceUrl === 'string'
        ? settings.instanceUrl
        : undefined) ?? credential?.description;
    if (!credential?.accessToken || !instanceUrl) {
      throw new Error('Mastodon credential or instance URL not found');
    }
    await this.mastodonService.editStatus(
      instanceUrl,
      EncryptionUtil.decrypt(credential.accessToken),
      String(post.externalId),
      htmlToText(post.description),
    );
  }

  /**
   * Title, body and the AI disclosure level the article's channel settings
   * carry. dev.to keeps the article's published state and every field not sent.
   */
  private async editDevtoArticle(
    organizationId: string,
    post: PostForPlatformEdit,
  ): Promise<void> {
    const credential = post.credentialId
      ? await this.prisma.credential.findFirst({
          select: { accessToken: true },
          where: scopedWhere(organizationId, { id: post.credentialId }),
        })
      : null;
    if (!credential?.accessToken) {
      throw new Error('Dev.to credential not found');
    }
    const articleId = Number(post.externalId);
    if (!Number.isSafeInteger(articleId) || articleId < 1) {
      throw new Error('Dev.to article id is not a number');
    }
    const settings = resolveChannelTargetSettings(
      CredentialPlatform.DEV_TO,
      post.targetSettings,
    );
    const disclosure = readDevtoAiDisclosureLevel(
      typeof settings.aiDisclosureLevel === 'string'
        ? settings.aiDisclosureLevel
        : undefined,
    );
    if ('error' in disclosure) {
      throw new Error(disclosure.error);
    }
    await this.devtoService.updateArticle(
      EncryptionUtil.decrypt(credential.accessToken),
      articleId,
      {
        aiDisclosureLevel: disclosure.level,
        bodyMarkdown: htmlToDevtoMarkdown(post.description),
        title: post.label ?? undefined,
      },
    );
  }

  /** LinkedIn changes the commentary only; media and audience stay as posted. */
  private async editLinkedInPost(
    organizationId: string,
    post: PostForPlatformEdit,
  ): Promise<void> {
    if (!post.credentialId || !post.externalId?.startsWith('urn:li:')) {
      throw new Error('LinkedIn account or post URN not found');
    }
    await this.linkedInPostEditService.updatePostText(
      organizationId,
      post.brandId,
      post.externalId,
      htmlToText(post.description),
      post.credentialId,
    );
  }

  /** YouTube keeps title and description; tags and category are carried over. */
  private async editYoutubeVideo(
    organizationId: string,
    post: PostForPlatformEdit,
  ): Promise<void> {
    if (!post.credentialId || !post.externalId) {
      throw new Error('YouTube account or video id not found');
    }
    await this.youtubeService.updateVideoText(
      organizationId,
      post.brandId,
      post.externalId,
      {
        description: htmlToText(post.description),
        title: post.label || YOUTUBE_DEFAULT_VIDEO_TITLE,
      },
      post.credentialId,
    );
  }

  /** The workspace token and channel the message was posted with. */
  /** The Ghost site is the credential's `externalId`, the Admin API key its token. */
  private async editGhostPost(
    organizationId: string,
    post: PostForPlatformEdit,
  ): Promise<void> {
    const account = await this.ghostService.getCredentialApiKey(
      organizationId,
      post.brandId,
      post.credentialId ?? undefined,
    );
    if (!account || !post.externalId) {
      throw new Error('Ghost account or post not found');
    }
    await this.ghostService.updatePost(
      account.ghostUrl,
      account.apiKey,
      post.externalId,
      { html: post.description, title: post.label ?? 'Untitled' },
    );
  }

  /** `externalId` is the update's resource name, `accounts/…/localPosts/…`. */
  private async editGoogleBusinessPost(
    organizationId: string,
    post: PostForPlatformEdit,
  ): Promise<void> {
    if (!post.externalId) {
      throw new Error('Google Business post not found');
    }
    const credential = await this.googleBusinessService.refreshToken(
      organizationId,
      post.brandId,
      post.credentialId ?? undefined,
    );
    await this.googleBusinessService.updateLocalPostSummary(
      credential,
      post.externalId,
      htmlToText(post.description),
    );
  }

  /**
   * Genfeed publishes a Shopify post as a product: the title is the product
   * title and the text its description. The shop is the credential's
   * `externalHandle`.
   */
  private async editShopifyProduct(
    organizationId: string,
    post: PostForPlatformEdit,
  ): Promise<void> {
    const credential = post.credentialId
      ? await this.prisma.credential.findFirst({
          select: { accessToken: true, externalHandle: true },
          where: scopedWhere(organizationId, { id: post.credentialId }),
        })
      : null;
    if (
      !credential?.accessToken ||
      !credential.externalHandle ||
      !post.externalId
    ) {
      throw new Error('Shopify shop or product not found');
    }
    const product = await this.shopifyService.updateProduct(
      credential.externalHandle,
      EncryptionUtil.decrypt(credential.accessToken),
      post.externalId,
      { bodyHtml: post.description, title: post.label ?? 'Untitled' },
    );
    if (!product) {
      throw new Error('Shopify did not accept the product update');
    }
  }

  private async editRedditPost(
    organizationId: string,
    post: PostForPlatformEdit,
  ): Promise<void> {
    if (!post.externalId) {
      throw new Error('Reddit post id not found');
    }
    await this.redditPostEditService.updateSelfText(
      organizationId,
      post.brandId,
      post.externalId,
      htmlToText(post.description),
      post.credentialId ?? undefined,
    );
  }

  private async editSlackMessage(
    organizationId: string,
    post: PostForPlatformEdit,
  ): Promise<void> {
    const credential = await this.findCredentialSecret(
      organizationId,
      post.credentialId,
    );
    const channelId = readChannelSettingString(
      resolveChannelTargetSettings(
        CredentialPlatform.SLACK,
        post.targetSettings,
      ),
      'channelId',
    );
    if (!credential || !channelId || !post.externalId) {
      throw new Error('Slack workspace token, channel or message not found');
    }
    await this.slackService.updateMessage(credential, {
      channelId,
      text: escapeChatMarkup(htmlToText(post.description)),
      ts: post.externalId,
    });
  }

  /** The connected group is the credential's identity; the platform bot edits. */
  private async editTelegramMessage(
    organizationId: string,
    post: PostForPlatformEdit,
  ): Promise<void> {
    const credential = post.credentialId
      ? await this.prisma.credential.findFirst({
          select: { externalId: true },
          where: scopedWhere(organizationId, { id: post.credentialId }),
        })
      : null;
    const botToken = this.configService.get('TELEGRAM_BOT_TOKEN');
    if (!credential?.externalId || !botToken || !post.externalId) {
      throw new Error('Telegram group, bot token or message not found');
    }
    await this.telegramBotApi.edit(String(botToken), {
      chatId: credential.externalId,
      hasMedia: post.hasMedia,
      messageId: post.externalId,
      text: escapeChatMarkup(htmlToText(post.description)),
    });
  }

  /** The webhook the message was posted through is the credential's token. */
  private async editDiscordMessage(
    organizationId: string,
    post: PostForPlatformEdit,
  ): Promise<void> {
    const webhookPath = await this.findCredentialSecret(
      organizationId,
      post.credentialId,
    );
    if (
      !webhookPath ||
      !DISCORD_WEBHOOK_PATH_PATTERN.test(webhookPath) ||
      !post.externalId
    ) {
      throw new Error('Discord webhook or message not found');
    }
    await this.discordWebhook.edit(
      webhookPath,
      post.externalId,
      htmlToText(post.description),
    );
  }

  /** The decrypted token of a credential, or null when it has none. */
  private async findCredentialSecret(
    organizationId: string,
    credentialId: string | null,
  ): Promise<string | null> {
    if (!credentialId) return null;
    const credential = await this.prisma.credential.findFirst({
      select: { accessToken: true },
      where: scopedWhere(organizationId, { id: credentialId }),
    });
    return credential?.accessToken
      ? EncryptionUtil.decrypt(credential.accessToken)
      : null;
  }

  /**
   * The site is the credential's `externalId`. A post left as a draft on
   * WordPress (no publish time) stays a draft; any other stays published.
   */
  private async editWordpressPost(
    organizationId: string,
    post: PostForPlatformEdit,
  ): Promise<void> {
    const credential = post.credentialId
      ? await this.prisma.credential.findFirst({
          select: { accessToken: true, externalId: true },
          where: scopedWhere(organizationId, { id: post.credentialId }),
        })
      : null;
    if (
      !credential?.accessToken ||
      !credential.externalId ||
      !post.externalId
    ) {
      throw new Error('WordPress credential, site or post not found');
    }
    await this.wordpressService.updatePost(
      EncryptionUtil.decrypt(credential.accessToken),
      credential.externalId,
      post.externalId,
      {
        content: post.description,
        status: post.publishedAt ? 'publish' : 'draft',
        title: post.label ?? 'Untitled',
      },
    );
  }

  /** Title and HTML body; the newsletter post keeps its status. */
  private async editBeehiivPost(
    organizationId: string,
    post: PostForPlatformEdit,
  ): Promise<void> {
    if (!post.credentialId || !post.externalId) {
      throw new Error('Beehiiv account or post not found');
    }
    const { apiKey, publicationId } =
      await this.beehiivService.getDecryptedApiKey(
        organizationId,
        post.brandId,
        post.credentialId,
      );
    await this.beehiivService.updatePost(
      apiKey,
      publicationId,
      post.externalId,
      {
        contentHtml: post.description,
        title: post.label ?? 'Untitled',
      },
    );
  }
}
