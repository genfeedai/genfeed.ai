import { assertYoutubeAvailable } from '@api/action-origin/youtube-app-only.policy';
import {
  linkedInActivityDate,
  normalizeTrackedPostLink,
  parseTrackPostLinkInput,
} from '@api/collections/posts/services/post-link-tracking.util';
import { recordExternalPublicationWrite } from '@api/collections/posts/services/post-publication-capture.write';
import { LinkedInService } from '@api/services/integrations/linkedin/services/linkedin.service';
import { LINKEDIN_MEMBER_POST_ANALYTICS_SCOPE } from '@api/services/integrations/linkedin/utils/linkedin-auth-scopes.util';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import {
  YoutubeMetadataService,
  type YoutubeVideoMetadata,
} from '@api/services/integrations/youtube/services/modules/youtube-metadata.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type {
  ExtensionPublicationCaptureInput,
  ExtensionPublicationCaptureScope,
  PublicationCaptureOptions,
  TrackPostLinkInput,
} from '@genfeedai/contracts/interfaces/content/extension-publication.interface';
import { CredentialPlatform } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

const LINKEDIN_POST_URN_PATTERN = /urn:li:(?:share|ugcPost):\d+/;
const LINKEDIN_ACTIVITY_ID_PATTERN = /(?:activity-|urn:li:activity:)(\d+)/;
const LINKEDIN_POSTS_SLUG_PATTERN = /\/posts\/([^/_]+)_/;

@Traced()
@Injectable()
export class PostLinkTrackingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly twitter: TwitterService,
    private readonly youtube: YoutubeMetadataService,
    private readonly linkedin: LinkedInService,
  ) {}

  async trackLink(
    input: TrackPostLinkInput,
    scope: ExtensionPublicationCaptureScope,
  ) {
    const parsed = parseTrackPostLinkInput(input);
    if (
      !scope.organizationId ||
      !scope.userId ||
      !scope.brandId ||
      parsed.brandId !== scope.brandId
    )
      throw new ForbiddenException(
        'Post link must match the authenticated brand context',
      );
    const brand = await this.prisma.brand.findFirst({
      where: {
        id: scope.brandId,
        organizationId: scope.organizationId,
        isDeleted: false,
      },
      select: { id: true },
    });
    if (!brand)
      throw new ForbiddenException(
        'Publication brand is unavailable in this organization',
      );

    const normalized = normalizeTrackedPostLink(parsed.url);
    const capture: ExtensionPublicationCaptureInput = {
      brandId: parsed.brandId,
      platform: normalized.platform,
      publicationKind: 'post',
      url: normalized.url ?? parsed.url,
      description: '',
      publicationDate: new Date().toISOString(),
    };
    let thread: PublicationCaptureOptions['thread'];
    if (normalized.platform === 'twitter') {
      if (!normalized.externalId)
        throw new BadRequestException('Invalid X post link');
      const credentials = await this.prisma.credential.findMany({
        where: {
          organizationId: scope.organizationId,
          brandId: scope.brandId,
          platform: CredentialPlatform.TWITTER,
          isDeleted: false,
          isConnected: true,
        },
        select: { id: true },
        take: 2,
      });
      let tweet:
        | Awaited<ReturnType<TwitterService['getTweetById']>>
        | undefined;
      if (credentials.length === 1) {
        try {
          tweet = await this.twitter.getTweetById(normalized.externalId, {
            organizationId: scope.organizationId,
            brandId: scope.brandId,
            credentialId: credentials[0].id,
          });
        } catch {
          /* Retry this public read with the app client. */
        }
      }
      if (!tweet) {
        try {
          tweet = await this.twitter.getTweetById(normalized.externalId);
        } catch {
          throw new BadRequestException(
            "Couldn't read that X post. Check the link and that the post is public.",
          );
        }
      }
      if (!tweet.authorId || !tweet.createdAt)
        throw new BadRequestException(
          "Couldn't read that X post's author or publication date",
        );
      thread = {
        conversationExternalId:
          tweet.conversationId && tweet.conversationId !== tweet.id
            ? tweet.conversationId
            : undefined,
        repliedToExternalId: tweet.repliedToId,
        repliedToAuthorId: tweet.repliedToAuthorId,
      };
      capture.description = tweet.text;
      capture.publicationDate = tweet.createdAt;
      capture.author = {
        externalId: tweet.authorId,
        ...(tweet.authorUsername ? { handle: tweet.authorUsername } : {}),
      };
    } else if (normalized.platform === 'youtube') {
      assertYoutubeAvailable();
      if (!normalized.externalId)
        throw new BadRequestException('Invalid YouTube video link');
      const video = await this.readYoutubeVideo(
        normalized.externalId,
        scope.organizationId,
        scope.brandId,
      );
      if (!video.channelId || !video.publishedAt)
        throw new BadRequestException(
          "Couldn't read that YouTube video's channel or publication date.",
        );
      capture.description = video.title || video.description || '';
      capture.publicationDate = video.publishedAt.toISOString();
      capture.author = { externalId: video.channelId };
    } else {
      const url = new URL(parsed.url);
      const token = decodeURIComponent(url.pathname);
      const urn = LINKEDIN_POST_URN_PATTERN.exec(token)?.[0];
      const activityId = LINKEDIN_ACTIVITY_ID_PATTERN.exec(token)?.[1];
      const handle = LINKEDIN_POSTS_SLUG_PATTERN.exec(token)?.[1];
      capture.description = parsed.title ?? '';
      capture.publicationDate =
        linkedInActivityDate(activityId)?.toISOString() ??
        parsed.publishedAt ??
        capture.publicationDate;
      if (handle) capture.author = { handle };
      if (urn) {
        capture.externalId = urn;
        const verified = await this.verifyLinkedInPost(urn, scope);
        if (verified) {
          capture.author = { externalId: verified.externalId };
          capture.publicationDate = verified.item.createdAt.toISOString();
          capture.description = verified.item.text || capture.description;
          return recordExternalPublicationWrite(this.prisma, capture, scope, {
            origin: 'source-post',
          });
        }
      }
    }
    return recordExternalPublicationWrite(this.prisma, capture, scope, {
      origin: 'link',
      ...(thread ? { thread } : {}),
    });
  }

  /** A pasted URL alone cannot establish authorship for collection. */
  private async verifyLinkedInPost(
    urn: string,
    scope: ExtensionPublicationCaptureScope,
  ) {
    const accounts = await this.prisma.credential.findMany({
      where: {
        organizationId: scope.organizationId,
        brandId: scope.brandId,
        platform: CredentialPlatform.LINKEDIN,
        isConnected: true,
        isDeleted: false,
        grantedScopes: { has: LINKEDIN_MEMBER_POST_ANALYTICS_SCOPE },
      },
      select: { id: true, externalId: true },
      take: 2,
    });
    const account = accounts.length === 1 ? accounts[0] : undefined;
    if (!account?.externalId) return null;
    const page = await this.linkedin
      .listPublishVerificationPage(
        scope.organizationId,
        scope.brandId,
        account.id,
        account.externalId,
      )
      .catch(() => null);
    const item = page?.items.find(
      (entry) => entry.id === urn && !entry.isReply,
    );
    return item ? { item, externalId: account.externalId } : null;
  }

  /**
   * Reads a video with the server's API key when one is configured, then as the
   * brand's connected YouTube channel, so an owned unlisted or private video
   * resolves too. Each failure names its cause.
   */
  private async readYoutubeVideo(
    videoId: string,
    organizationId: string,
    brandId: string,
  ): Promise<YoutubeVideoMetadata> {
    const hasApiKey = this.youtube.isApiKeyConfigured();
    if (hasApiKey) {
      const video = await this.youtube.getVideoMetadata(videoId);
      if (video) return video;
    }

    const credentials = await this.prisma.credential.findMany({
      where: {
        organizationId,
        brandId,
        platform: CredentialPlatform.YOUTUBE,
        isDeleted: false,
        isConnected: true,
      },
      select: { id: true },
      take: 5,
    });
    if (credentials.length === 0) {
      if (!hasApiKey)
        throw new ServiceUnavailableException(
          "YouTube links can't be read yet: the server has no YOUTUBE_API_KEY and this brand has no connected YouTube channel. Connect the channel that owns the video, or ask an administrator to set YOUTUBE_API_KEY.",
        );
      throw new BadRequestException(
        "Couldn't read that YouTube video. It may be private, unavailable or not found. To track a private or unlisted video, connect the YouTube channel that owns it.",
      );
    }

    let isChannelUnreachable = false;
    for (const credential of credentials) {
      try {
        const video = await this.youtube.getVideoMetadataAsChannel(
          organizationId,
          brandId,
          videoId,
          credential.id,
        );
        if (video) return video;
      } catch {
        isChannelUnreachable = true;
      }
    }
    if (isChannelUnreachable)
      throw new BadRequestException(
        "Couldn't read that YouTube video with the connected channel. Reconnect the YouTube channel and try again.",
      );
    throw new BadRequestException(
      "Couldn't read that YouTube video. It may be private, unavailable or not found.",
    );
  }
}
