import { CredentialRefreshTargetMissingException } from '@api/collections/credentials/credential-refresh-rejected.exception';
import {
  asYoutubeRequestAuth,
  type YoutubeRequestAuth,
} from '@api/services/integrations/youtube/services/modules/youtube-api-auth.util';
import {
  isYoutubeCommentsDisabledError,
  isYoutubeVideoMissingError,
} from '@api/services/integrations/youtube/services/modules/youtube-api-failure.util';
import { YoutubeAuthService } from '@api/services/integrations/youtube/services/modules/youtube-auth.service';
import { lazyYoutubeClient } from '@api/services/integrations/youtube/utils/youtube-client.util';
import { cleanYouTubeLinksInText } from '@helpers/utm/youtube-url.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class YoutubeCommentsService {
  private readonly constructorName = this.constructor.name;
  private readonly youtubeAPI = lazyYoutubeClient({ version: 'v3' });

  constructor(
    private readonly authService: YoutubeAuthService,
    private readonly loggerService: LoggerService,
  ) {}

  private async getAuthenticatedChannelContext(
    organizationId: string,
    brandId: string,
    credentialId?: string,
  ): Promise<{
    auth: YoutubeRequestAuth;
    channelId: string;
  }> {
    const auth = asYoutubeRequestAuth(
      await this.authService.refreshToken(
        organizationId,
        brandId,
        credentialId,
      ),
    );

    const channelResponse = await (await this.youtubeAPI()).channels.list({
      auth,
      mine: true,
      part: ['id'],
    });

    const channelId = channelResponse.data.items?.[0]?.id;

    if (!channelId) {
      throw new Error('Could not retrieve channel ID for authenticated user');
    }

    return { auth, channelId };
  }

  /**
   * List recent top-level comments across the authenticated channel.
   */
  async listRecentChannelComments(
    organizationId: string,
    brandId: string,
    options: {
      maxResults?: number;
      pageToken?: string;
    } = {},
    credentialId?: string,
  ): Promise<{
    comments: YoutubeChannelComment[];
    nextPageToken?: string;
  }> {
    const url = `${this.constructorName} listRecentChannelComments`;

    try {
      const { auth, channelId } = await this.getAuthenticatedChannelContext(
        organizationId,
        brandId,
        credentialId,
      );

      const response = await (await this.youtubeAPI()).commentThreads.list({
        allThreadsRelatedToChannelId: channelId,
        auth,
        maxResults: Math.min(Math.max(options.maxResults ?? 25, 1), 100),
        order: 'time',
        pageToken: options.pageToken,
        part: ['snippet'],
        textFormat: 'plainText',
      });

      const comments = (response.data.items ?? []).flatMap((thread) => {
        const threadSnippet = thread.snippet;
        const topLevelComment = threadSnippet?.topLevelComment;
        const commentSnippet = topLevelComment?.snippet;
        const commentId = topLevelComment?.id;
        const videoId = threadSnippet?.videoId;

        if (!commentId || !videoId || !commentSnippet?.textDisplay) {
          return [];
        }

        return [
          {
            authorChannelId: commentSnippet.authorChannelId?.value ?? undefined,
            authorDisplayName: commentSnippet.authorDisplayName ?? undefined,
            authorProfileImageUrl:
              commentSnippet.authorProfileImageUrl ?? undefined,
            commentId,
            likeCount: commentSnippet.likeCount ?? 0,
            publishedAt: commentSnippet.publishedAt ?? undefined,
            text: commentSnippet.textOriginal ?? commentSnippet.textDisplay,
            updatedAt: commentSnippet.updatedAt ?? undefined,
            videoId,
            videoUrl: `https://www.youtube.com/watch?v=${videoId}`,
          },
        ];
      });

      this.loggerService.log(`${url} completed`, {
        channelId,
        count: comments.length,
      });

      return {
        comments,
        nextPageToken: response.data.nextPageToken ?? undefined,
      };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /**
   * Post a top-level comment on a YouTube video
   * @param organizationId The organization ID
   * @param brandId The brand ID
   * @param videoId The YouTube video ID
   * @param text The comment text
   * @returns The comment ID
   */
  /**
   * @param credentialId - which connected YouTube channel this runs as. A brand
   *   may hold several; without an id this falls back to its oldest one.
   */
  async postComment(
    organizationId: string,
    brandId: string,
    videoId: string,
    text: string,
    credentialId?: string,
  ): Promise<{ commentId: string }> {
    const url = `${this.constructorName} postComment`;

    try {
      this.loggerService.log(`${url} started`, {
        textLength: text.length,
        videoId,
      });

      const { auth, channelId } = await this.getAuthenticatedChannelContext(
        organizationId,
        brandId,
        credentialId,
      );

      // Post the comment using commentThreads.insert
      const response = await (await this.youtubeAPI()).commentThreads.insert({
        auth,
        part: ['snippet'],
        requestBody: {
          snippet: {
            channelId,
            topLevelComment: {
              snippet: {
                textOriginal: cleanYouTubeLinksInText(text),
              },
            },
            videoId,
          },
        },
      });

      const commentId = response.data.id;

      if (!commentId) {
        throw new Error('Failed to post comment - no comment ID returned');
      }

      this.loggerService.log(`${url} completed`, { commentId, videoId });

      return { commentId };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /**
   * Reply to an existing top-level YouTube comment.
   */
  async replyToComment(
    organizationId: string,
    brandId: string,
    parentCommentId: string,
    text: string,
    credentialId?: string,
  ): Promise<{ commentId: string }> {
    const url = `${this.constructorName} replyToComment`;

    try {
      this.loggerService.log(`${url} started`, {
        parentCommentId,
        textLength: text.length,
      });

      const auth = asYoutubeRequestAuth(
        await this.authService.refreshToken(
          organizationId,
          brandId,
          credentialId,
        ),
      );

      const response = await (await this.youtubeAPI()).comments.insert({
        auth,
        part: ['snippet'],
        requestBody: {
          snippet: {
            parentId: parentCommentId,
            textOriginal: cleanYouTubeLinksInText(text),
          },
        },
      });

      const commentId = response.data.id;

      if (!commentId) {
        throw new Error('Failed to reply to comment - no comment ID returned');
      }

      this.loggerService.log(`${url} completed`, {
        commentId,
        parentCommentId,
      });

      return { commentId };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  async listVideoComments(
    organizationId: string,
    brandId: string,
    videoId: string,
    maxResults = 25,
    credentialId?: string,
  ): Promise<
    Array<{
      authorAvatarUrl?: string;
      authorChannelId?: string;
      authorChannelUrl?: string;
      authorDisplayName?: string;
      commentId: string;
      createdAt: Date;
      text: string;
      threadId: string;
    }>
  > {
    const url = `${this.constructorName} listVideoComments`;

    try {
      const auth = asYoutubeRequestAuth(
        await this.authService.refreshToken(
          organizationId,
          brandId,
          credentialId,
        ),
      );
      const response = await (await this.youtubeAPI()).commentThreads.list({
        auth,
        maxResults: Math.min(Math.max(maxResults, 1), 100),
        order: 'time',
        part: ['id', 'snippet'],
        textFormat: 'plainText',
        videoId,
      });

      return (response.data.items ?? []).flatMap((item) => {
        const comment = item.snippet?.topLevelComment;
        const snippet = comment?.snippet;
        const commentId = comment?.id;
        const threadId = item.id;
        const text = snippet?.textOriginal ?? snippet?.textDisplay;

        if (!commentId || !threadId || !text) {
          return [];
        }

        const authorChannelId =
          typeof snippet?.authorChannelId === 'object' &&
          snippet.authorChannelId
            ? (snippet.authorChannelId.value ?? undefined)
            : undefined;

        return [
          {
            authorAvatarUrl: snippet?.authorProfileImageUrl ?? undefined,
            authorChannelId,
            authorChannelUrl: snippet?.authorChannelUrl ?? undefined,
            authorDisplayName: snippet?.authorDisplayName ?? undefined,
            commentId,
            createdAt: snippet?.publishedAt
              ? new Date(snippet.publishedAt)
              : new Date(),
            text,
            threadId,
          },
        ];
      });
    } catch (error: unknown) {
      // A deleted or private video is an owned post gone from YouTube, and a
      // video with comments switched off has nothing to read. The inbox sync
      // skips both, so neither is a fault to report on every sweep.
      if (isYoutubeVideoMissingError(error)) {
        this.loggerService.warn(`${url} skipped: video no longer exists`, {
          videoId,
        });
      } else if (isYoutubeCommentsDisabledError(error)) {
        this.loggerService.warn(`${url} skipped: comments are disabled`, {
          videoId,
        });
      } else {
        this.loggerService.error(`${url} failed`, error);
      }
      throw error;
    }
  }

  /**
   * Post a top-level comment on a YouTube video
   * @param organizationId The organization ID
   * @param brandId The brand ID
   * @param videoId The YouTube video ID
   * @param text The comment text
   * @returns The comment ID
   */

  async postCommentReply(
    organizationId: string,
    brandId: string,
    parentCommentId: string,
    text: string,
    credentialId?: string,
  ): Promise<{ commentId: string }> {
    const url = `${this.constructorName} postCommentReply`;

    try {
      this.loggerService.log(`${url} started`, {
        parentCommentId,
        textLength: text.length,
      });

      const auth = asYoutubeRequestAuth(
        await this.authService.refreshToken(
          organizationId,
          brandId,
          credentialId,
        ),
      );
      const response = await (await this.youtubeAPI()).comments.insert({
        auth,
        part: ['snippet'],
        requestBody: {
          snippet: {
            parentId: parentCommentId,
            textOriginal: cleanYouTubeLinksInText(text),
          },
        },
      });

      const commentId = response.data.id;
      if (!commentId) {
        throw new Error(
          'Failed to post comment reply - no comment ID returned',
        );
      }

      this.loggerService.log(`${url} completed`, {
        commentId,
        parentCommentId,
      });

      return { commentId };
    } catch (error: unknown) {
      // A channel with no connected YouTube credential cannot reply: the
      // caller refuses it by message, and it is not a fault to report.
      if (error instanceof CredentialRefreshTargetMissingException) {
        this.loggerService.warn(`${url} skipped: no connected credential`, {
          organizationId,
        });
      } else {
        this.loggerService.error(`${url} failed`, error);
      }
      throw error;
    }
  }
}

export interface YoutubeChannelComment {
  commentId: string;
  videoId: string;
  videoUrl: string;
  text: string;
  authorChannelId?: string;
  authorDisplayName?: string;
  authorProfileImageUrl?: string;
  likeCount: number;
  publishedAt?: string;
  updatedAt?: string;
}
