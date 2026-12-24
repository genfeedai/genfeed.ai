import { YoutubeAuthService } from '@api/services/integrations/youtube/services/modules/youtube-auth.service';
import { htmlToText } from '@api/shared/utils/html-to-text/html-to-text.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

/** YouTube Data API v3 `posts.imageUpload` endpoint (1-10 images per post). */
const YOUTUBE_POST_IMAGE_UPLOAD_URL =
  'https://youtube.googleapis.com/upload/youtube/v3/posts/image';
/** YouTube Data API v3 `posts.insert` endpoint. */
const YOUTUBE_POSTS_INSERT_URL =
  'https://youtube.googleapis.com/youtube/v3/posts';
const YOUTUBE_MAX_CAROUSEL_IMAGES = 10;
/** Documented 16 MiB limit per image on `posts.imageUpload`. */
const YOUTUBE_MAX_POST_IMAGE_BYTES = 16 * 1024 * 1024;
const YOUTUBE_ACCEPTED_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/gif',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

@Traced()
@Injectable()
export class YoutubePostsService {
  private readonly constructorName = this.constructor.name;

  constructor(
    private readonly httpService: HttpService,
    private readonly authService: YoutubeAuthService,
    private readonly loggerService: LoggerService,
  ) {}

  /**
   * Publishes a 1-10 image Community post / carousel via YouTube Data API v3
   * `posts.imageUpload` + `posts.insert`.
   */
  async publishImagePost(
    organizationId: string,
    brandId: string,
    channelId: string,
    imageUrls: string[],
    description: string,
    credentialId?: string,
  ): Promise<string> {
    const logPrefix = `${this.constructorName} publishImagePost (${imageUrls.length} images)`;
    const trimmedChannelId = channelId.trim();
    if (!trimmedChannelId) {
      throw new Error('YouTube channel ID is required to publish image posts');
    }
    if (
      imageUrls.length === 0 ||
      imageUrls.length > YOUTUBE_MAX_CAROUSEL_IMAGES
    ) {
      throw new Error('YouTube image posts require between 1 and 10 images');
    }

    try {
      this.loggerService.log(`${logPrefix} started`);

      const auth = await this.authService.refreshToken(
        organizationId,
        brandId,
        credentialId,
      );
      const tokenResponse = await auth.getAccessToken();
      const accessToken =
        (typeof tokenResponse === 'string'
          ? tokenResponse
          : tokenResponse?.token) ?? auth.credentials?.access_token;
      if (!accessToken) {
        throw new Error('YouTube access token is unavailable');
      }

      const uploadSignal = AbortSignal.timeout(5 * 60_000);
      const uploadTokens: string[] = [];

      for (const imageUrl of imageUrls) {
        const token = await this.uploadPostImage(
          trimmedChannelId,
          imageUrl,
          accessToken,
          uploadSignal,
        );
        uploadTokens.push(token);
      }

      const textDisplay = htmlToText(description).trim();
      const insertResponse = await firstValueFrom(
        this.httpService.post<{ id?: string }>(
          `${YOUTUBE_POSTS_INSERT_URL}?part=id,snippet,attachments`,
          {
            attachments: {
              imageAttachments: uploadTokens.map((uploadToken) => ({
                uploadToken,
              })),
            },
            snippet: {
              channelId: trimmedChannelId,
              ...(textDisplay ? { textDisplay } : {}),
            },
          },
          {
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            signal: uploadSignal,
            timeout: 30_000,
          },
        ),
      );

      const postId = insertResponse.data?.id?.trim();
      if (!postId) {
        throw new Error('Failed to publish YouTube image post');
      }

      this.loggerService.log(`${logPrefix} completed`, {
        youtubePostId: postId,
      });
      return postId;
    } catch (error: unknown) {
      this.loggerService.error(`${logPrefix} failed`, {
        error: getErrorMessage(error),
      });
      throw error;
    }
  }

  private async uploadPostImage(
    channelId: string,
    imageUrl: string,
    accessToken: string,
    signal: AbortSignal,
  ): Promise<string> {
    const downloadResponse = await firstValueFrom(
      this.httpService.get<ArrayBuffer | Buffer>(imageUrl, {
        responseType: 'arraybuffer',
        signal,
        timeout: 30_000,
      }),
    );
    const imageBytes = Buffer.isBuffer(downloadResponse.data)
      ? downloadResponse.data
      : Buffer.from(downloadResponse.data);
    if (imageBytes.byteLength === 0) {
      throw new Error('YouTube source image is empty');
    }
    if (imageBytes.byteLength > YOUTUBE_MAX_POST_IMAGE_BYTES) {
      throw new Error('YouTube image exceeds the 16 MiB upload limit');
    }

    const rawContentType =
      typeof downloadResponse.headers?.['content-type'] === 'string'
        ? downloadResponse.headers['content-type']
            .split(';')[0]
            ?.trim()
            .toLowerCase()
        : undefined;
    const contentType =
      rawContentType && YOUTUBE_ACCEPTED_IMAGE_MIME_TYPES.has(rawContentType)
        ? rawContentType
        : 'application/octet-stream';

    const uploadResponse = await firstValueFrom(
      this.httpService.post<{ imageUploadToken?: string }>(
        `${YOUTUBE_POST_IMAGE_UPLOAD_URL}?channelId=${encodeURIComponent(channelId)}`,
        imageBytes,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': contentType,
          },
          signal,
          timeout: 60_000,
        },
      ),
    );

    const token = uploadResponse.data?.imageUploadToken?.trim();
    if (!token) {
      throw new Error('YouTube image upload did not return an upload token');
    }
    return token;
  }
}
