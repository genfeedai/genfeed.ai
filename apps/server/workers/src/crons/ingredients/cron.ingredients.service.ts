import { ActivitiesService } from '@api/collections/activities/services/activities.service';
import {
  DIRECT_UPLOAD_WINDOW_SECONDS,
  INGREDIENT_IMAGE_PROCESSING_TIMEOUT_MS,
  INGREDIENT_PROCESSING_TIMEOUT_ERROR,
  INGREDIENT_PROCESSING_TIMEOUT_MS,
} from '@api/collections/ingredients/constants/processing-timeout.constants';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { HiggsFieldPollQueueService } from '@api/queues/higgsfield-poll/higgsfield-poll-queue.service';
import { ReplicatePollQueueService } from '@api/queues/replicate-poll/replicate-poll-queue.service';
import { VideoProviderPollQueueService } from '@api/queues/video-provider-poll/video-provider-poll-queue.service';
import { VoyagerPollQueueService } from '@api/queues/voyager-poll/voyager-poll-queue.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { CacheService } from '@api/services/cache/cache.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import {
  ActivityKey,
  categoryToPlural,
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import {
  HIGGSFIELD_POLL_MAX_ATTEMPTS,
  REPLICATE_POLL_MAX_ATTEMPTS,
  VIDEO_PROVIDER_POLL_MAX_ATTEMPTS,
  VOYAGER_POLL_MAX_ATTEMPTS,
} from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { PrismaService } from '@libs/prisma/prisma.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Injectable } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { ConfigService } from '@workers/config/config.service';
import {
  type IngredientDispatch,
  readIngredientDispatches,
  type TimedOutIngredientDoc,
} from '@workers/crons/ingredients/timed-out-ingredient-dispatch.util';

const PREDICTION_ID_WITH_INDEX_PATTERN = /^(.+)_(\d+)$/;

const CINEMA_STUDIO_REQUEST_FILTER = {
  category: IngredientCategory.VIDEO,
  metadata: {
    is: {
      externalProvider: 'higgsfield',
      model: MODEL_KEYS.HIGGSFIELD_CINEMA_STUDIO,
    },
  },
};

const ACCEPTED_VIDEO_REQUEST_FILTER = {
  category: IngredientCategory.VIDEO,
  metadata: {
    is: {
      externalId: { not: null },
      externalProvider: {
        in: [
          'replicate',
          'higgsfield',
          'fal',
          'heygen',
          'fliq',
          'beatapi',
          'klingai',
          'voyager',
        ],
      },
    },
  },
};

/**
 * Type for ingredient results loaded with metadata.
 */
interface IngredientWithMetadataDoc {
  id: string;
  category: string;
  s3Key?: string | null;
  metadata: {
    height?: number | null;
    id: string;
    width?: number | null;
  } | null;
  metadataId: string;
}

interface TimedOutPredictionDoc {
  category: IngredientCategory;
  id: unknown;
  metadata: { externalId?: string | null } | null;
  organizationId?: string | null;
}

const UNKNOWN_CAUSE_TAG = 'unknown';
const PROCESSING_TIMEOUT_MS = INGREDIENT_PROCESSING_TIMEOUT_MS;
const IMAGE_TIMEOUT_MS = INGREDIENT_IMAGE_PROCESSING_TIMEOUT_MS;
const MAX_REPORTED_IDS = 10;

/**
 * Cron service for handling ingredient processing timeouts
 * Checks for ingredients stuck in PROCESSING status for more than 30 minutes
 * (10 for an image) and marks them as FAILED
 */
@Injectable()
export class CronIngredientsService {
  private replicateRecoveryCursor: string | undefined;
  private videoRecoveryCursor: string | undefined;
  private higgsfieldRecoveryCursor: string | undefined;
  private readonly constructorName: string = String(this.constructor.name);

  // Lock keys for distributed locking (prevents race conditions across instances)
  private static readonly LOCK_KEY_STUCK_INGREDIENTS = 'cron:ingredients:stuck';
  private static readonly LOCK_KEY_METADATA_REFRESH =
    'cron:ingredients:metadata';
  /** A timed-out prediction is asked about for this long, then left to an operator. */
  private static readonly TIMEOUT_RECOVERY_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
  private static readonly TIMEOUT_RECOVERY_BATCH = 100;
  // Lock TTL: 10 minutes (should be longer than max expected execution time)
  private static readonly LOCK_TTL_SECONDS = 600;
  /** Persisted so status readers (e.g. MCP get_job_status) see why it failed. */
  private static readonly PROCESSING_TIMEOUT_FAILURE = {
    generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
    status: IngredientStatus.FAILED,
  } as const;

  // Category → processing/failed activity key mapping
  private static readonly CATEGORY_ACTIVITY_KEYS: Record<
    string,
    { processing: ActivityKey; failed: ActivityKey }
  > = {
    [IngredientCategory.IMAGE]: {
      failed: ActivityKey.IMAGE_FAILED,
      processing: ActivityKey.IMAGE_PROCESSING,
    },
    [IngredientCategory.MUSIC]: {
      failed: ActivityKey.MUSIC_FAILED,
      processing: ActivityKey.MUSIC_PROCESSING,
    },
    [IngredientCategory.VIDEO]: {
      failed: ActivityKey.VIDEO_FAILED,
      processing: ActivityKey.VIDEO_PROCESSING,
    },
    [IngredientCategory.VOICE]: {
      failed: ActivityKey.VOICE_FAILED,
      processing: ActivityKey.VOICE_PROCESSING,
    },
  };

  constructor(
    private readonly activitiesService: ActivitiesService,
    private readonly activityRecorder: ActivityRecorderService,
    private readonly ingredientsService: IngredientsService,
    private readonly metadataService: MetadataService,
    private readonly filesClientService: FilesClientService,
    private readonly configService: ConfigService,
    private readonly cacheService: CacheService,
    private readonly logger: LoggerService,
    private readonly replicatePollQueue: ReplicatePollQueueService,
    private readonly higgsfieldPollQueue: HiggsFieldPollQueueService,
    private readonly videoProviderPollQueue: VideoProviderPollQueueService,
    private readonly voyagerPollQueue: VoyagerPollQueueService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Check for stuck processing ingredients every 10 minutes
   * Finds ingredients with PROCESSING status created more than 30 minutes ago
   * (10 minutes for an image) and marks them as FAILED
   *
   * Uses distributed locking to prevent race conditions across multiple instances
   */
  async checkStuckProcessingIngredients() {
    const context = `${this.constructorName} checkStuckProcessingIngredients`;

    // Use distributed lock to prevent concurrent execution across instances
    const acquired = await this.cacheService.acquireLock(
      CronIngredientsService.LOCK_KEY_STUCK_INGREDIENTS,
      CronIngredientsService.LOCK_TTL_SECONDS,
    );

    if (!acquired) {
      return this.logger.debug(
        'Ingredient timeout check already running (lock held), skipping this cycle',
        context,
      );
    }

    const startTime = Date.now();

    try {
      this.logger.log('Checking for stuck processing ingredients', context);

      const stuckIngredients = await this.findStuckIngredients();

      const stuckCount = stuckIngredients.docs?.length || 0;

      if (stuckCount === 0) {
        this.logger.debug('No stuck processing ingredients found', context);
        return;
      }

      this.logger.log(`Found ${stuckCount} stuck processing ingredients`, {
        context,
        count: stuckCount,
      });

      const result = await this.failStuckIngredients(stuckIngredients.docs);
      const changed = new Set(result.modifiedIds);
      const timedOut = stuckIngredients.docs.filter((row) =>
        changed.has(String(row.id)),
      );

      const duration = Date.now() - startTime;
      this.logger.log(
        `Ingredient timeout check completed in ${duration}ms. Marked ${result.modifiedCount} ingredients as FAILED`,
        {
          context,
          duration,
          found: stuckCount,
          updated: result.modifiedCount,
        },
      );

      await this.reportTimedOutIngredients(
        timedOut as unknown as TimedOutIngredientDoc[],
        result.modifiedCount,
        context,
      );

      // Update corresponding activity records from _PROCESSING to _FAILED
      let activitiesUpdated = 0;
      for (const ingredient of timedOut) {
        try {
          const {
            id: ingredientId,
            category,
            userId,
            organizationId,
          } = ingredient;
          const keys = CronIngredientsService.CATEGORY_ACTIVITY_KEYS[category];
          if (!keys || !userId || !organizationId) continue;

          const existingActivity =
            await this.activitiesService.findByActionValue(
              keys.processing,
              ingredientId,
              userId,
              organizationId,
            );

          if (!existingActivity) {
            continue;
          }

          let parsedValue: Record<string, unknown> = {};
          try {
            parsedValue =
              typeof existingActivity.value === 'string'
                ? JSON.parse(existingActivity.value)
                : existingActivity.value;
          } catch {
            parsedValue = { ingredientId: existingActivity.value };
          }

          await this.activityRecorder.update(existingActivity, {
            key: keys.failed,
            value: JSON.stringify({
              ...parsedValue,
              error: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
              ingredientId,
            }),
          });
          activitiesUpdated++;
        } catch (error: unknown) {
          this.logger.error(
            `Failed to update activity for ingredient ${(ingredient as { id: string }).id}`,
            error,
            context,
          );
        }
      }

      if (activitiesUpdated > 0) {
        this.logger.log(
          `Updated ${activitiesUpdated} activity records from PROCESSING to FAILED`,
          context,
        );
      }
    } catch (error: unknown) {
      this.logger.error(
        'Ingredient timeout check cycle failed',
        error,
        context,
      );
    } finally {
      await this.recoverTimedOutPredictions(context);
      await this.recoverOtherVideoRequests(context);
      await this.recoverHiggsfieldRequests(context);
      await this.cacheService.releaseLock(
        CronIngredientsService.LOCK_KEY_STUCK_INGREDIENTS,
      );
    }
  }

  private timeoutFilter() {
    // An accepted video waits for its provider while the recovery reads below
    // still ask about it. Past that window nobody does, so it fails as well.
    const createdAt = {
      gte: new Date(
        Date.now() - CronIngredientsService.TIMEOUT_RECOVERY_WINDOW_MS,
      ),
    };
    return {
      NOT: [
        { ...CINEMA_STUDIO_REQUEST_FILTER, createdAt },
        { ...ACCEPTED_VIDEO_REQUEST_FILTER, createdAt },
        // The caller of a direct upload was given this long to send the file
        // and confirm it; failing the row sooner makes the confirm a 404.
        {
          createdAt: {
            gte: new Date(Date.now() - DIRECT_UPLOAD_WINDOW_SECONDS * 1000),
          },
          origin: IngredientOrigin.UPLOADED,
        },
      ],
      OR: [
        // An image comes back in seconds to a couple of minutes, so one
        // that has not by now is not coming: fail it fast so a caller
        // polling for the result gets an error, not an endless wait.
        {
          category: IngredientCategory.IMAGE,
          createdAt: { lt: new Date(Date.now() - IMAGE_TIMEOUT_MS) },
        },
        { createdAt: { lt: new Date(Date.now() - PROCESSING_TIMEOUT_MS) } },
      ],
      isDeleted: false,
      status: IngredientStatus.PROCESSING,
    };
  }

  private findStuckIngredients() {
    return this.ingredientsService.findAll(
      { include: { metadata: true }, where: this.timeoutFilter() },
      { limit: 100, pagination: false },
    );
  }

  private failStuckIngredients(docs: readonly { id: unknown }[]) {
    // A provider can accept a video after the scan but before this write.
    return this.ingredientsService.patchAll(
      {
        ...this.timeoutFilter(),
        id: { in: docs.map((row) => String(row.id)) },
      },
      CronIngredientsService.PROCESSING_TIMEOUT_FAILURE,
      { returnIds: true },
    );
  }

  /** Saved provider identities survive the API process and a failed first enqueue. */
  private async recoverHiggsfieldRequests(context: string): Promise<void> {
    try {
      const candidates = await this.ingredientsService.findAll(
        {
          include: { metadata: true },
          where: {
            ...(this.higgsfieldRecoveryCursor
              ? { id: { gt: this.higgsfieldRecoveryCursor } }
              : {}),
            category: IngredientCategory.VIDEO,
            metadata: {
              is: { externalProvider: 'higgsfield', externalId: { not: null } },
            },
            createdAt: {
              gte: new Date(
                Date.now() - CronIngredientsService.TIMEOUT_RECOVERY_WINDOW_MS,
              ),
              lt: new Date(Date.now() - PROCESSING_TIMEOUT_MS),
            },
            isDeleted: false,
            organizationId: { not: null },
            OR: [
              { status: IngredientStatus.PROCESSING },
              {
                status: IngredientStatus.FAILED,
                generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
              },
            ],
          },
        },
        { limit: 100, pagination: false, sort: { id: 1 } },
      );
      const docs = candidates.docs as unknown as TimedOutPredictionDoc[];
      for (const ingredient of docs) {
        const externalId = ingredient.metadata?.externalId;
        if (!externalId || !ingredient.organizationId) continue;
        await this.higgsfieldPollQueue.schedule({
          attempt: HIGGSFIELD_POLL_MAX_ATTEMPTS,
          externalId,
          ingredientId: String(ingredient.id),
          organizationId: ingredient.organizationId,
        });
      }
      this.higgsfieldRecoveryCursor =
        docs.length === 100 ? String(docs[docs.length - 1].id) : undefined;
    } catch (error: unknown) {
      this.logger.error(
        'Higgsfield first-poll recovery failed',
        error,
        context,
      );
    }
  }

  private async recoverOtherVideoRequests(context: string): Promise<void> {
    try {
      const candidates = await this.ingredientsService.findAll(
        {
          include: { metadata: true },
          where: {
            category: IngredientCategory.VIDEO,
            isDeleted: false,
            organizationId: { not: null },
            ...(this.videoRecoveryCursor
              ? { id: { gt: this.videoRecoveryCursor } }
              : {}),
            createdAt: {
              lt: new Date(Date.now() - PROCESSING_TIMEOUT_MS),
              gte: new Date(
                Date.now() - CronIngredientsService.TIMEOUT_RECOVERY_WINDOW_MS,
              ),
            },
            metadata: {
              is: {
                externalProvider: {
                  in: [
                    'fal',
                    'heygen',
                    'fliq',
                    'beatapi',
                    'klingai',
                    'voyager',
                  ],
                },
                externalId: { not: null },
              },
            },
            OR: [
              { status: IngredientStatus.PROCESSING },
              {
                status: IngredientStatus.FAILED,
                generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
              },
            ],
          },
        },
        { limit: 100, pagination: false, sort: { id: 1 } },
      );
      this.videoRecoveryCursor =
        candidates.docs.length === 100
          ? String(candidates.docs[candidates.docs.length - 1].id)
          : undefined;
      for (const ingredient of candidates.docs) {
        const provider = ingredient.metadata?.externalProvider;
        const externalId = ingredient.metadata?.externalId;
        if (!externalId || !ingredient.organizationId) continue;
        const common = {
          externalId,
          ingredientId: String(ingredient.id),
          organizationId: ingredient.organizationId,
        };
        if (provider === 'voyager') {
          await this.voyagerPollQueue.schedule({
            ...common,
            attempt: VOYAGER_POLL_MAX_ATTEMPTS,
          });
        } else if (
          provider === 'fal' ||
          provider === 'heygen' ||
          provider === 'fliq' ||
          provider === 'beatapi' ||
          provider === 'klingai'
        ) {
          await this.videoProviderPollQueue.recover({
            ...common,
            provider,
            attempt: VIDEO_PROVIDER_POLL_MAX_ATTEMPTS,
          });
        }
      }
    } catch (error: unknown) {
      this.logger.error('Video provider recovery failed', error, context);
    }
  }

  /**
   * The timeout above is a guess: the provider may have failed, or may still
   * deliver. Its credit hold stays reserved until the provider says which, so
   * every timed-out Replicate prediction gets one status read per sweep. The
   * poll processor charges a finished output, or releases the hold on a
   * confirmed failure, and leaves an unfinished prediction funded. Starting at
   * the polling ceiling keeps each read a single request.
   */
  private async recoverTimedOutPredictions(context: string): Promise<void> {
    try {
      const timedOut = await this.ingredientsService.findAll(
        {
          include: { metadata: true },
          where: {
            ...(this.replicateRecoveryCursor
              ? { id: { gt: this.replicateRecoveryCursor } }
              : {}),
            OR: [
              { status: IngredientStatus.PROCESSING },
              {
                status: IngredientStatus.FAILED,
                generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
              },
            ],
            isDeleted: false,
            metadata: {
              is: { externalId: { not: null }, externalProvider: 'replicate' },
            },
            organizationId: { not: null },
            updatedAt: {
              lt: new Date(Date.now() - PROCESSING_TIMEOUT_MS),
              gte: new Date(
                Date.now() - CronIngredientsService.TIMEOUT_RECOVERY_WINDOW_MS,
              ),
            },
          },
        },
        {
          limit: CronIngredientsService.TIMEOUT_RECOVERY_BATCH,
          pagination: false,
          sort: { id: 1 },
        },
      );
      this.replicateRecoveryCursor =
        timedOut.docs.length === CronIngredientsService.TIMEOUT_RECOVERY_BATCH
          ? String(timedOut.docs[timedOut.docs.length - 1].id)
          : undefined;
      let scheduled = 0;
      for (const ingredient of timedOut.docs as unknown as TimedOutPredictionDoc[]) {
        const stored = ingredient.metadata?.externalId;
        if (!stored || !ingredient.organizationId) continue;
        // A batch output is stored as `<prediction>_<index>`.
        const batch = PREDICTION_ID_WITH_INDEX_PATTERN.exec(stored);
        const jobId = await this.replicatePollQueue.recover({
          attempt: REPLICATE_POLL_MAX_ATTEMPTS,
          category: ingredient.category,
          externalId: batch ? batch[1] : stored,
          ingredientId: String(ingredient.id),
          organizationId: ingredient.organizationId,
          ...(batch ? { outputIndex: Number(batch[2]) } : {}),
        });
        if (jobId) scheduled += 1;
      }
      if (scheduled > 0)
        this.logger.log(
          `Scheduled ${scheduled} status reads for timed-out predictions`,
          { context, scheduled },
        );
    } catch (error: unknown) {
      this.logger.error('Timed-out prediction recovery failed', error, context);
    }
  }

  /**
   * A generation that outlives the timeout is a provider or dispatch fault,
   * not a user error: report it so it is seen, not only logged. Its credit
   * hold is not released here; the hold recovery sweep owns that decision
   * because the provider may still have produced output.
   */
  private async reportTimedOutIngredients(
    docs: TimedOutIngredientDoc[],
    modifiedCount: number,
    context: string,
  ): Promise<void> {
    if (modifiedCount === 0) {
      return;
    }

    let dispatches = new Map<string, IngredientDispatch>();
    try {
      dispatches = await readIngredientDispatches(this.prisma, docs);
    } catch (error: unknown) {
      // The alert and the activity updates must not depend on this detail.
      this.logger.error(
        'Reading timed-out generation dispatch state failed',
        error,
        context,
      );
    }
    const providerOf = (ingredient: TimedOutIngredientDoc) =>
      ingredient.metadata?.externalProvider ??
      dispatches.get(String(ingredient.id))?.provider ??
      UNKNOWN_CAUSE_TAG;

    // One event per provider and model, so the cause (a provider that stalls,
    // a webhook that never arrived, a job that never left the worker) reads
    // from the tags. Ids and prompts stay out of the tags.
    const groups = new Map<string, TimedOutIngredientDoc[]>();
    for (const ingredient of docs) {
      const provider = providerOf(ingredient);
      const model = ingredient.modelUsed ?? ingredient.metadata?.model;
      const key = `${provider}\u0000${model ?? UNKNOWN_CAUSE_TAG}\u0000${ingredient.category ?? UNKNOWN_CAUSE_TAG}\u0000${ingredient.origin ?? UNKNOWN_CAUSE_TAG}`;
      const group = groups.get(key);
      if (group) {
        group.push(ingredient);
      } else {
        groups.set(key, [ingredient]);
      }
    }

    for (const group of groups.values()) {
      const [first] = group;
      const ingredientIds = group
        .slice(0, MAX_REPORTED_IDS)
        .map((ingredient) => String(ingredient.id));

      const dispatchStates: Record<string, number> = {};
      for (const ingredient of group) {
        const state =
          dispatches.get(String(ingredient.id))?.state ?? UNKNOWN_CAUSE_TAG;
        dispatchStates[state] = (dispatchStates[state] ?? 0) + 1;
      }

      Sentry.captureMessage('Studio generations timed out while processing', {
        extra: {
          count: group.length,
          // A missing provider id does not prove that the provider never got
          // the request, so count the last step each one is known to reach.
          dispatchStates,
          ingredientIds,
          lastStages: [
            ...new Set(
              group.map(
                (ingredient) => ingredient.generationStage ?? UNKNOWN_CAUSE_TAG,
              ),
            ),
          ],
          modifiedCount,
        },
        level: 'error',
        tags: {
          category: first.category ?? UNKNOWN_CAUSE_TAG,
          cron: 'ingredient-processing-timeout',
          model: first.modelUsed ?? first.metadata?.model ?? UNKNOWN_CAUSE_TAG,
          // Tells an upload nobody finished from a generation that stalled.
          origin: first.origin ?? UNKNOWN_CAUSE_TAG,
          provider: providerOf(first),
        },
      });
    }

    const ingredientIds = docs
      .slice(0, MAX_REPORTED_IDS)
      .map((ingredient) => String(ingredient.id));

    this.logger.debug(
      `Marked ingredients as FAILED: ${ingredientIds.join(', ')}${docs.length > MAX_REPORTED_IDS ? '...' : ''}`,
      context,
    );
  }

  /**
   * Manual trigger for testing (not scheduled)
   */
  async triggerTimeoutCheck(): Promise<{
    found: number;
    updated: number;
  }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(`${url} triggered manually`);

    const stuckIngredients = await this.findStuckIngredients();

    const stuckCount = stuckIngredients.docs?.length || 0;

    if (stuckCount === 0) {
      return { found: 0, updated: 0 };
    }

    const result = await this.failStuckIngredients(stuckIngredients.docs);

    return {
      found: stuckCount,
      updated: result.modifiedCount,
    };
  }

  /**
   * The stored object key is the identity; the ID-derived URL only resolves
   * for media that predates stored keys.
   */
  private metadataSourceUrl(
    ingredient: IngredientWithMetadataDoc,
  ): Promise<string> {
    if (ingredient.s3Key)
      return this.filesClientService.getPresignedDownloadUrlForObjectKey(
        ingredient.s3Key,
      );
    return Promise.resolve(
      `${this.configService.ingredientsEndpoint}/${categoryToPlural(ingredient.category)}/${ingredient.id}`,
    );
  }

  /**
   * Refresh metadata for completed videos and images with missing or zero width/height
   * Runs every 6 hours to ensure completed assets have proper metadata dimensions
   *
   * Uses distributed locking to prevent race conditions across multiple instances
   */
  async refreshMissingMetadataDimensions() {
    const context = `${this.constructorName} refreshMissingMetadataDimensions`;

    // Use distributed lock to prevent concurrent execution across instances
    const acquired = await this.cacheService.acquireLock(
      CronIngredientsService.LOCK_KEY_METADATA_REFRESH,
      CronIngredientsService.LOCK_TTL_SECONDS,
    );

    if (!acquired) {
      return this.logger.debug(
        'Metadata refresh already running (lock held), skipping this cycle',
        context,
      );
    }

    const startTime = Date.now();

    try {
      this.logger.log(
        'Checking for completed ingredients with missing dimensions',
        context,
      );

      // Find completed videos and images with missing or zero width/height in metadata
      const ingredientsNeedingRefresh = await this.ingredientsService.findAll(
        {
          include: { metadata: true },
          where: {
            category: {
              in: [IngredientCategory.VIDEO, IngredientCategory.IMAGE],
            },
            isDeleted: false,
            metadataId: { not: null },
            status: IngredientStatus.GENERATED,
          },
        },
        {
          limit: 50, // Process max 50 ingredients per cycle to avoid overload
          pagination: false,
        },
      );

      const docsNeedingRefresh = (
        ingredientsNeedingRefresh.docs as unknown as IngredientWithMetadataDoc[]
      ).filter((ingredient) => {
        const { metadata } = ingredient;

        return (
          !metadata ||
          metadata.width === undefined ||
          metadata.width === null ||
          metadata.width <= 0 ||
          metadata.height === undefined ||
          metadata.height === null ||
          metadata.height <= 0
        );
      });

      const foundCount = docsNeedingRefresh.length;

      if (foundCount === 0) {
        this.logger.debug(
          'No ingredients with missing dimensions found',
          context,
        );
        return;
      }

      this.logger.log(
        `Found ${foundCount} completed ingredients with missing dimensions`,
        {
          context,
          count: foundCount,
        },
      );

      let successCount = 0;
      let errorCount = 0;

      // Process each ingredient
      const docs = docsNeedingRefresh;

      for (const ingredient of docs) {
        try {
          const ingredientId = ingredient.id.toString();
          const ingredientUrl = await this.metadataSourceUrl(ingredient);

          // Extract metadata from the file URL
          const uploadMeta =
            await this.filesClientService.extractMetadataFromUrl(ingredientUrl);

          // Only update if we got valid dimensions
          if (
            uploadMeta.width &&
            uploadMeta.width > 0 &&
            uploadMeta.height &&
            uploadMeta.height > 0
          ) {
            const updateData: Partial<Record<string, unknown>> = {
              height: uploadMeta.height,
              width: uploadMeta.width,
            };

            // Update size for both videos and images
            if (uploadMeta.size !== undefined) {
              updateData.size = uploadMeta.size;
            }

            // Only update duration and hasAudio for videos (not images)
            if (ingredient.category === IngredientCategory.VIDEO) {
              if (
                uploadMeta.duration !== undefined &&
                uploadMeta.duration > 0
              ) {
                updateData.duration = uploadMeta.duration;
              }

              // Use hasAudio from extractMetadataFromUrl (which checks for audio streams)
              if (uploadMeta.hasAudio !== undefined) {
                updateData.hasAudio = uploadMeta.hasAudio;
              }
            }

            await this.metadataService.patch(ingredient.metadataId, updateData);
            successCount++;

            this.logger.debug(
              `Refreshed metadata for ingredient ${ingredientId}: ${uploadMeta.width}x${uploadMeta.height}`,
              context,
            );
          } else {
            this.logger.warn(
              `Could not extract valid dimensions for ingredient ${ingredientId}`,
              {
                context,
                ingredientId,
                uploadMeta,
              },
            );
            errorCount++;
          }
        } catch (error: unknown) {
          errorCount++;
          this.logger.error(
            `Failed to refresh metadata for ingredient ${ingredient.id}`,
            error,
            context,
          );
        }
      }

      const duration = Date.now() - startTime;
      this.logger.log(
        `Metadata refresh completed in ${duration}ms. Processed ${foundCount} ingredients: ${successCount} succeeded, ${errorCount} failed`,
        {
          context,
          duration,
          failed: errorCount,
          found: foundCount,
          succeeded: successCount,
        },
      );
    } catch (error: unknown) {
      this.logger.error('Metadata refresh cycle failed', error, context);
    } finally {
      await this.cacheService.releaseLock(
        CronIngredientsService.LOCK_KEY_METADATA_REFRESH,
      );
    }
  }

  /**
   * Manual trigger for testing metadata refresh (not scheduled)
   * Note: This will fail if the cron is already running (lock held)
   */
  async triggerMetadataRefresh(): Promise<{
    found: number;
    succeeded: number;
    failed: number;
  }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(`${url} triggered manually`);

    // Call the method directly - it will handle locking internally
    await this.refreshMissingMetadataDimensions();
    // Return counts would need to be tracked differently for manual trigger
    return { failed: 0, found: 0, succeeded: 0 };
  }
}
