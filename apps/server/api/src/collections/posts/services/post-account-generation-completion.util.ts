import type { GenerateAccountPostDto } from '@api/collections/posts/dto/generate-account-post.dto';
import type { PostDocument } from '@api/collections/posts/post.schema';
import type { AccountGenerationRun } from '@api/collections/posts/services/post-account-generation.types';
import type { PostAccountLearningService } from '@api/collections/posts/services/post-account-learning.service';
import type { TrendReferenceCorpusService } from '@api/collections/trends/services/trend-reference-corpus.service';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import {
  ActivityEntityModel,
  ActivityKey,
  ActivitySource,
} from '@genfeedai/contracts';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';

/** Post-dispatch bookkeeping that must never turn a saved draft into a failure. */
export const recordCompletedPost = traced(
  'recordCompletedPost',
  async (deps: {
    activityRecorder: ActivityRecorderService;
    learning: PostAccountLearningService;
    logger: LoggerService;
    trendReferenceCorpusService: TrendReferenceCorpusService;
    dto: GenerateAccountPostDto;
    run: AccountGenerationRun;
    post: PostDocument;
    createdPosts: PostDocument[];
    session: Awaited<ReturnType<PostAccountLearningService['resolve']>>;
  }): Promise<void> => {
    const { dto, run, post, session, createdPosts } = deps;
    const postId = String(post.id);
    try {
      await deps.learning.bindArtifact(
        session,
        createdPosts.findIndex((created) => String(created.id) === postId),
        postId,
        post.description,
      );
      await deps.activityRecorder.record({
        brandId: run.identity.brandId,
        entityId: postId,
        entityModel: ActivityEntityModel.POST,
        key: ActivityKey.POST_GENERATED,
        organizationId: run.identity.organizationId,
        source: ActivitySource.POST_GENERATION,
        userId: run.identity.userId,
        value: postId,
      });
    } catch (error) {
      deps.logger.warn(
        'PostAccountGenerationService completion bookkeeping failed',
        {
          error: error instanceof Error ? error.message : String(error),
          postId,
        },
      );
    }
    try {
      await recordLineage(deps.trendReferenceCorpusService, dto, run, postId);
    } catch (lineageError) {
      deps.logger.warn('Failed to record post remix lineage', {
        error:
          lineageError instanceof Error
            ? lineageError.message
            : String(lineageError),
        postId,
      });
    }
  },
);

async function recordLineage(
  trendReferenceCorpusService: TrendReferenceCorpusService,
  dto: GenerateAccountPostDto,
  run: AccountGenerationRun,
  postId: string,
): Promise<void> {
  const metadata: Record<string, unknown> = {};
  if (dto.sourceReferenceIds?.length)
    metadata.sourceReferenceIds = dto.sourceReferenceIds.map(String);
  if (dto.sourceUrl) metadata.sourceUrl = dto.sourceUrl;
  if (dto.trendId) {
    metadata.trendId = String(dto.trendId);
    metadata.trendIds = [String(dto.trendId)];
  }
  if (Object.keys(metadata).length === 0) return;
  await trendReferenceCorpusService.recordPostRemixLineage({
    brandId: run.identity.brandId,
    draftType: dto.format === 'thread' ? 'thread' : 'tweet',
    generatedBy: 'posts-generation',
    metadata,
    organizationId: run.identity.organizationId,
    platforms: [run.context.account.platform],
    postId,
    prompt: dto.topic,
  });
}
