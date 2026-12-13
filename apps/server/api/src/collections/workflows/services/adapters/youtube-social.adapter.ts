import { matchesCommentKeywords } from '@api/collections/workflows/utils/comment-keyword-match.util';
import { YoutubeService } from '@api/services/integrations/youtube/services/youtube.service';
import type {
  CommentChecker,
  CommentTriggerOutput,
} from '@genfeedai/workflows/engine';
import { Injectable } from '@nestjs/common';

@Injectable()
export class YoutubeSocialAdapter {
  constructor(private readonly youtubeService: YoutubeService) {}

  createCommentChecker(): CommentChecker {
    return async (params) => {
      const {
        organizationId,
        brandId,
        contentIds,
        credentialId,
        keywords,
        excludeKeywords,
        lastCommentId,
      } = params;

      if (!brandId) {
        throw new Error('brandId is required for YouTube comment polling');
      }

      const result = await this.youtubeService.listRecentChannelComments(
        organizationId,
        brandId,
        { maxResults: 50 },
        credentialId,
      );

      for (const comment of result.comments) {
        if (comment.commentId === lastCommentId) {
          break;
        }

        if (contentIds.length > 0 && !contentIds.includes(comment.videoId)) {
          continue;
        }

        if (!matchesCommentKeywords(comment.text, keywords, excludeKeywords)) {
          continue;
        }

        return this.toCommentTriggerOutput(comment);
      }

      return null;
    };
  }

  private toCommentTriggerOutput(
    comment: Awaited<
      ReturnType<YoutubeService['listRecentChannelComments']>
    >['comments'][number],
  ): CommentTriggerOutput {
    return {
      authorId: comment.authorChannelId,
      authorUsername: comment.authorDisplayName,
      commentId: comment.commentId,
      commentedAt: comment.publishedAt,
      contentId: comment.videoId,
      contentUrl: comment.videoUrl,
      platform: 'youtube',
      postId: comment.commentId,
      text: comment.text,
      videoId: comment.videoId,
    };
  }
}
