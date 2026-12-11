import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ModelProvider } from '@genfeedai/contracts';
import { Injectable } from '@nestjs/common';
import { CronExternalVoiceCatalogService } from '@workers/crons/external-voice-catalog/cron.external-voice-catalog.service';
import { CronFalModelWatcherService } from '@workers/crons/fal-model-watcher/cron.fal-model-watcher.service';
import { CronHiggsfieldModelWatcherService } from '@workers/crons/higgsfield-model-watcher/cron.higgsfield-model-watcher.service';
import { CronIngredientsService } from '@workers/crons/ingredients/cron.ingredients.service';
import { CronMediaPerceptionService } from '@workers/crons/media-perception/cron.media-perception.service';
import { CronModelDeprecationService } from '@workers/crons/model-deprecation/cron.model-deprecation.service';
import { CronModelWatcherService } from '@workers/crons/model-watcher/cron.model-watcher.service';
import { CronOutlierLibraryReadService } from '@workers/crons/outlier-library/cron.outlier-library-read.service';
import { CronBeatApiModelWatcherService } from '@workers/crons/provider-catalog-watcher/cron.beatapi-model-watcher.service';
import { CronOpenRouterModelWatcherService } from '@workers/crons/provider-catalog-watcher/cron.openrouter-model-watcher.service';
import { CronTranscriptPurgeService } from '@workers/crons/transcript-purge/cron.transcript-purge.service';
import { CronTurboRunReconcileService } from '@workers/crons/turbo-run/cron.turbo-run-reconcile.service';
import { CronVideoRetentionService } from '@workers/crons/video-retention/cron.video-retention.service';
import { CronWorkflowArtifactsService } from '@workers/crons/workflow-artifacts/cron.workflow-artifacts.service';
import { PlatformMediaSchedulesService } from '@workers/scheduling/platform-media-schedules.service';
import {
  PLATFORM_SCHEDULED_TASKS,
  type PlatformTaskHandler,
} from '@workers/scheduling/platform-schedules.constants';

/** Model, media, ingredient and turbo-run maintenance tasks. */
@Injectable()
export class PlatformMediaTaskHandlers {
  constructor(
    private readonly turboRun: CronTurboRunReconcileService,
    private readonly falModelWatcher: CronFalModelWatcherService,
    private readonly higgsfieldModelWatcher: CronHiggsfieldModelWatcherService,
    private readonly beatApiModelWatcher: CronBeatApiModelWatcherService,
    private readonly openRouterModelWatcher: CronOpenRouterModelWatcherService,
    private readonly ingredients: CronIngredientsService,
    private readonly mediaPerception: CronMediaPerceptionService,
    private readonly modelDeprecation: CronModelDeprecationService,
    private readonly modelWatcher: CronModelWatcherService,
    private readonly outlierLibraryRead: CronOutlierLibraryReadService,
    private readonly transcriptPurge: CronTranscriptPurgeService,
    private readonly videoRetention: CronVideoRetentionService,
    private readonly workflowArtifacts: CronWorkflowArtifactsService,
    private readonly externalVoiceCatalog: CronExternalVoiceCatalogService,
    private readonly mediaSchedules: PlatformMediaSchedulesService,
    private readonly prisma: PrismaService,
  ) {}

  /** A retired provider's watcher does not run, so it lists nothing new. */
  private async unlessProviderRetired(
    provider: ModelProvider | 'beatapi',
    run: () => Promise<unknown>,
  ): Promise<unknown> {
    const setting = await this.prisma.providerRoutingSetting.findUnique({
      select: { retiredAt: true },
      where: { provider },
    });
    return setting?.retiredAt ? undefined : run();
  }

  createHandlers() {
    return {
      [PLATFORM_SCHEDULED_TASKS.CRUN_TASK_RECONCILE]: () =>
        this.mediaSchedules.reconcileCrunTasks(),
      [PLATFORM_SCHEDULED_TASKS.CRUN_CONTRACT_SYNC]: () =>
        this.mediaSchedules.synchronizeCrunContracts(),
      [PLATFORM_SCHEDULED_TASKS.TURBO_RUN_CREDIT_SETTLEMENT_RECONCILE]: () =>
        this.turboRun.reconcileSettlementShortfalls(),
      [PLATFORM_SCHEDULED_TASKS.TURBO_RUN_RECONCILE]: () =>
        this.turboRun.resumeStrandedTurboRuns(),
      [PLATFORM_SCHEDULED_TASKS.TURBO_PROJECT_RECONCILE]: () =>
        this.turboRun.reconcileTurboProjects(),
      [PLATFORM_SCHEDULED_TASKS.EDITOR_RENDER_RECONCILE]: () =>
        this.mediaSchedules.reconcileEditorRenders(),
      [PLATFORM_SCHEDULED_TASKS.FAL_MODEL_DISCOVERY]: () =>
        this.unlessProviderRetired(ModelProvider.FAL, () =>
          this.falModelWatcher.refreshRegistryModels(),
        ),
      [PLATFORM_SCHEDULED_TASKS.HIGGSFIELD_MODEL_DISCOVERY]: () =>
        this.unlessProviderRetired(ModelProvider.HIGGSFIELD, () =>
          this.higgsfieldModelWatcher.discoverModels(),
        ),
      [PLATFORM_SCHEDULED_TASKS.BEATAPI_MODEL_DISCOVERY]: () =>
        this.unlessProviderRetired('beatapi', () =>
          this.beatApiModelWatcher.discoverModels(),
        ),
      [PLATFORM_SCHEDULED_TASKS.OPENROUTER_MODEL_DISCOVERY]: () =>
        this.unlessProviderRetired(ModelProvider.OPENROUTER, () =>
          this.openRouterModelWatcher.discoverModels(),
        ),
      [PLATFORM_SCHEDULED_TASKS.INGREDIENT_METADATA_REFRESH]: () =>
        this.ingredients.refreshMissingMetadataDimensions(),
      [PLATFORM_SCHEDULED_TASKS.INGREDIENT_PROCESSING_RECONCILE]: () =>
        this.ingredients.checkStuckProcessingIngredients(),
      [PLATFORM_SCHEDULED_TASKS.MEDIA_PERCEPTION_SWEEP]: () =>
        this.mediaPerception.queueDuePerceptions(),
      [PLATFORM_SCHEDULED_TASKS.MODEL_DEPRECATION]: () =>
        this.modelDeprecation.deprecateSupersededModels(),
      [PLATFORM_SCHEDULED_TASKS.RAW_CUT_CLIP_RECONCILE]: () =>
        this.mediaSchedules.reconcileRawCutClips(),
      [PLATFORM_SCHEDULED_TASKS.REPLICATE_MODEL_DISCOVERY]: () =>
        this.unlessProviderRetired(ModelProvider.REPLICATE, () =>
          this.modelWatcher.discoverNewModels(),
        ),
      [PLATFORM_SCHEDULED_TASKS.OUTLIER_LIBRARY_READ]: () =>
        this.outlierLibraryRead.readTrackedCreators(),
      [PLATFORM_SCHEDULED_TASKS.TRANSCRIPT_PURGE]: () =>
        this.transcriptPurge.purgeExpiredTranscripts(),
      [PLATFORM_SCHEDULED_TASKS.VIDEO_RETENTION]: () =>
        this.videoRetention.expireUnpostedVideos(),
      [PLATFORM_SCHEDULED_TASKS.WORKFLOW_ARTIFACT_CLEANUP]: () =>
        this.workflowArtifacts.queueExpiredArtifactCleanup(),
      [PLATFORM_SCHEDULED_TASKS.WORKFLOW_EXECUTION_PURGE]: () =>
        this.workflowArtifacts.purgeExpiredExecutions(),
      [PLATFORM_SCHEDULED_TASKS.AVATAR_TWIN_TRACKING]: () =>
        this.mediaSchedules.trackAvatarTwins(),
      [PLATFORM_SCHEDULED_TASKS.EXTERNAL_VOICE_CATALOG_SYNC]: () =>
        this.externalVoiceCatalog.syncFromProviders(),
    } satisfies Partial<
      Record<
        (typeof PLATFORM_SCHEDULED_TASKS)[keyof typeof PLATFORM_SCHEDULED_TASKS],
        PlatformTaskHandler
      >
    >;
  }
}
