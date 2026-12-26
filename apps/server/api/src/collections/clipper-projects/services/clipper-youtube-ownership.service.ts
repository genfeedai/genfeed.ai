import { assertYoutubeAvailable } from '@api/action-origin/youtube-app-only.policy';
import {
  normalizeYoutubeUrl,
  YOUTUBE_SOURCE_UNAVAILABLE_DETAIL,
  YOUTUBE_URL_UNSUPPORTED_DETAIL,
} from '@api/collections/workflows/services/youtube-url.util';
import { YoutubeMetadataService } from '@api/services/integrations/youtube/services/modules/youtube-metadata.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { CredentialPlatform } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

export const CLIPPER_YOUTUBE_CHANNEL_REQUIRED_DETAIL =
  'Connect the YouTube channel that owns this video to clip it from a link, or upload the video file instead.';
export const CLIPPER_YOUTUBE_NOT_OWNED_DETAIL =
  "This video isn't on a YouTube channel you connected. Connect the channel that owns it, or upload the video file instead.";
export const CLIPPER_YOUTUBE_RECONNECT_DETAIL =
  "Couldn't check this video with your connected YouTube channel. Reconnect the channel and try again, or upload the video file instead.";

interface ConnectedChannel {
  brandId: string | null;
  externalId: string | null;
  id: string;
}

/**
 * Clipper downloads a YouTube source, so a link starts a project only inside
 * the Genfeed app and only for a video on a channel the organization connected.
 */
@Traced()
@Injectable()
export class ClipperYoutubeOwnershipService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly youtubeMetadata: YoutubeMetadataService,
  ) {}

  async assertOwnVideo(
    youtubeUrl: string,
    organizationId: string,
  ): Promise<void> {
    assertYoutubeAvailable();
    const normalized = normalizeYoutubeUrl(youtubeUrl);
    if (!normalized) {
      throw new BadRequestException(YOUTUBE_URL_UNSUPPORTED_DETAIL);
    }

    // sql-risk-audit: ignore unbounded-read -- One organization's connected YouTube channels; a limit would refuse videos on the channels it left out.
    const channels = await this.prisma.credential.findMany({
      select: { brandId: true, externalId: true, id: true },
      where: {
        isConnected: true,
        isDeleted: false,
        organizationId,
        platform: CredentialPlatform.YOUTUBE,
      },
    });
    if (channels.length === 0) {
      throw new BadRequestException(CLIPPER_YOUTUBE_CHANNEL_REQUIRED_DETAIL);
    }

    const ownerChannelId = await this.readOwnerChannelId(
      normalized.videoId,
      organizationId,
      channels,
    );
    if (!channels.some(({ externalId }) => externalId === ownerChannelId)) {
      throw new BadRequestException(CLIPPER_YOUTUBE_NOT_OWNED_DETAIL);
    }
  }

  /**
   * Reads the video with the server's API key when one is configured, then as
   * each connected channel.
   */
  private async readOwnerChannelId(
    videoId: string,
    organizationId: string,
    channels: readonly ConnectedChannel[],
  ): Promise<string> {
    if (this.youtubeMetadata.isApiKeyConfigured()) {
      const video = await this.youtubeMetadata.getVideoMetadata(videoId);
      if (video?.channelId) return video.channelId;
    }

    let isChannelUnreachable = false;
    for (const { brandId, id } of channels) {
      if (!brandId) continue;
      try {
        const video = await this.youtubeMetadata.getVideoMetadataAsChannel(
          organizationId,
          brandId,
          videoId,
          id,
        );
        if (video?.channelId) return video.channelId;
      } catch {
        isChannelUnreachable = true;
      }
    }
    throw new BadRequestException(
      isChannelUnreachable
        ? CLIPPER_YOUTUBE_RECONNECT_DETAIL
        : YOUTUBE_SOURCE_UNAVAILABLE_DETAIL,
    );
  }
}
