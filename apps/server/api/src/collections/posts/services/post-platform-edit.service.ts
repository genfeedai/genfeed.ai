import { PostsService } from '@api/collections/posts/services/posts.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { DevtoService } from '@api/services/integrations/devto/services/devto.service';
import { LinkedInPostEditService } from '@api/services/integrations/linkedin/services/linkedin-post-edit.service';
import { MastodonService } from '@api/services/integrations/mastodon/services/mastodon.service';
import {
  htmlToDevtoMarkdown,
  readDevtoAiDisclosureLevel,
} from '@api/services/integrations/publishers/devto-html-to-markdown.util';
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
import { getPostEditCapability } from '@genfeedai/contracts/constants';
import type { PostPlatformEditResult } from '@genfeedai/contracts/interfaces';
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
  id: string;
  platform: string | null;
  targetSettings: unknown;
  url: string | null;
}

const PLATFORM_LABELS: Record<string, string> = {
  [CredentialPlatform.DEV_TO]: 'Dev.to',
  [CredentialPlatform.LINKEDIN]: 'LinkedIn',
  [CredentialPlatform.MASTODON]: 'Mastodon',
  [CredentialPlatform.YOUTUBE]: 'YouTube',
};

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
    private readonly logger: LoggerService,
  ) {}

  async editPost(params: PostEditParams): Promise<PostPlatformEditResult> {
    const { organizationId, postId } = params;
    const post = await this.prisma.post.findFirst({
      select: {
        brandId: true,
        credentialId: true,
        description: true,
        externalId: true,
        id: true,
        label: true,
        platform: true,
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
    await this.editOnPlatform(organizationId, { ...post, ...content });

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
        case CredentialPlatform.DEV_TO:
          await this.editDevtoArticle(organizationId, post);
          return;
        case CredentialPlatform.LINKEDIN:
          await this.editLinkedInPost(organizationId, post);
          return;
        case CredentialPlatform.MASTODON:
          await this.editMastodonStatus(organizationId, post);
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
}
