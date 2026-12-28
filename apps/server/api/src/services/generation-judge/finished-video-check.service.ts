import { updateGenerationHarness } from '@api/collections/ingredients/utils/generation-harness-update.util';
import { ServerFunnelCaptureService } from '@api/services/analytics/server-funnel-capture.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import {
  buildExportVerdict,
  buildFinishedVideoVerdict,
} from '@api/services/generation-judge/generation-judge-media.util';
import { buildGenerationJudgeVerdict } from '@api/services/generation-judge/generation-judge-verdict.util';
import type { FinishedVideoReadyEvent } from '@api/services/output-check/output-check.constants';
import {
  readVideoMergeSettings,
  stitchOverlapSeconds,
} from '@api/services/video-stitch/video-stitch.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { OUTPUT_CHECKED_EVENT } from '@genfeedai/contracts/constants';
import type {
  GenerationHarnessReceipt,
  GenerationJudgeVerdict,
  IVideoMergeSettings,
} from '@genfeedai/contracts/interfaces';
import { Prisma, toPrismaJson } from '@genfeedai/prisma';
import {
  buildVideoQaReport,
  DEFAULT_VIDEO_QA_BLACK_DURATION_SECONDS,
  DEFAULT_VIDEO_QA_FREEZE_DURATION_SECONDS,
  DEFAULT_VIDEO_QA_LOUDNESS_TARGET_LUFS,
  DEFAULT_VIDEO_QA_LOUDNESS_TOLERANCE_LUFS,
} from '@genfeedai/workflows/video-qa';
import { LoggerService } from '@libs/logger/logger.service';
import { readIngredientMediaUrl } from '@libs/media/media-url.util';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * The free check on a finished video: joined clips are inspected for faults,
 * missing or misplaced shots, lost sound and missing captions; an editor export
 * brings what it measured on its own file. The verdict is advisory: nothing is
 * put together again, and a check that cannot run never fails the video.
 */
@Traced()
@Injectable()
export class FinishedVideoCheckService {
  private readonly context = { service: FinishedVideoCheckService.name };

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesClientService,
    private readonly analytics: ServerFunnelCaptureService,
    private readonly logger: LoggerService,
  ) {}

  async check(event: FinishedVideoReadyEvent): Promise<void> {
    const { ingredientId, organizationId } = event;
    const row = await this.prisma.ingredient.findFirst({
      where: scopedWhere(organizationId, { id: ingredientId }),
    });
    const videoUrl = readIngredientMediaUrl(row);
    if (!row?.brandId || !videoUrl) return;

    const verdict = !(await this.isEnabled(organizationId))
      ? emptyVerdict('skipped')
      : event.exportAssessment
        ? buildExportVerdict(event.exportAssessment)
        : await this.inspect(
            event,
            videoUrl,
            readVideoMergeSettings(row.mergeSettings),
          );
    if (!(await this.save(event, row.brandId, verdict))) return;
    void this.analytics
      .capture({
        distinctId: row.userId ?? organizationId,
        event: OUTPUT_CHECKED_EVENT,
        organizationId,
        properties: {
          failure_codes: verdict.checks
            .filter((check) => check.passed === false)
            .map((check) => check.code),
          is_broken: verdict.isBroken === true,
          kind: 'finished_video',
          mode: 'observe',
          organization_id: organizationId,
          state: verdict.state,
        },
      })
      .catch(() => undefined);
  }

  private async isEnabled(organizationId: string): Promise<boolean> {
    const settings = await this.prisma.organizationSetting.findFirst({
      select: { isVerifyVideoEnabled: true },
      where: { organizationId },
    });
    return settings?.isVerifyVideoEnabled ?? true;
  }

  private async inspect(
    { isCaptionMissing, organizationId }: FinishedVideoReadyEvent,
    videoUrl: string,
    settings: IVideoMergeSettings,
  ): Promise<GenerationJudgeVerdict> {
    try {
      const shots = await this.plannedShots(organizationId, settings);
      const inspection = await this.files.inspectVideoQa({
        blackDurationSeconds: DEFAULT_VIDEO_QA_BLACK_DURATION_SECONDS,
        freezeDurationSeconds: DEFAULT_VIDEO_QA_FREEZE_DURATION_SECONDS,
        isBorderCheckEnabled: true,
        isContactSheetEnabled: false,
        ...(shots ? { shots } : {}),
        videoUrl,
      });
      const report = buildVideoQaReport({
        contract: {
          loudnessTargetLufs: DEFAULT_VIDEO_QA_LOUDNESS_TARGET_LUFS,
          loudnessToleranceLufs: DEFAULT_VIDEO_QA_LOUDNESS_TOLERANCE_LUFS,
        },
        inspection,
      });
      return buildFinishedVideoVerdict(
        buildGenerationJudgeVerdict(
          inspection,
          report,
          new Date().toISOString(),
        ),
        report,
        {
          ...(settings.isCaptionsEnabled
            ? { isCaptionMissing: isCaptionMissing === true }
            : {}),
          isMusicAdded: Boolean(settings.music),
          isMuted: settings.isMuteVideoAudio === true,
          shots: inspection.shots,
        },
      );
    } catch (error: unknown) {
      this.logger.warn('A finished video could not be checked', {
        ...this.context,
        error,
        organizationId,
      });
      return emptyVerdict('unavailable');
    }
  }

  /** The joined clips in order; undefined when one is gone or has no known place. */
  private async plannedShots(
    organizationId: string,
    settings: IVideoMergeSettings,
  ): Promise<{ transitionSeconds: number; urls: string[] } | undefined> {
    const { clipIds } = settings;
    const transitionSeconds = stitchOverlapSeconds(settings);
    if (!clipIds?.length || transitionSeconds === null) return undefined;
    const clips = await this.prisma.ingredient.findMany({
      where: scopedWhere(organizationId, { id: { in: [...new Set(clipIds)] } }),
    });
    const urlById = new Map(
      clips.map((clip) => [clip.id, readIngredientMediaUrl(clip)]),
    );
    const urls = clipIds.flatMap((id) => urlById.get(id) ?? []);
    return urls.length === clipIds.length
      ? { transitionSeconds, urls }
      : undefined;
  }

  /** False when the video already had a verdict. */
  private async save(
    { ingredientId, organizationId }: FinishedVideoReadyEvent,
    brandId: string,
    judge: GenerationJudgeVerdict,
  ): Promise<boolean> {
    // No model made this file, so it has no receipt until its check opens one.
    const receipt: GenerationHarnessReceipt = {
      appliedPacks: [],
      brandId,
      enhancedPrompt: '',
      judge,
      originalPrompt: '',
      source: 'request',
      status: 'skipped',
    };
    const { count } = await this.prisma.ingredient.updateMany({
      data: { generationHarness: toPrismaJson(receipt) },
      where: scopedWhere(organizationId, {
        generationHarness: { equals: Prisma.DbNull },
        id: ingredientId,
      }),
    });
    if (count > 0) return true;
    return (
      (await updateGenerationHarness(
        this.prisma,
        organizationId,
        ingredientId,
        (current) => (current.judge ? null : { ...current, judge }),
      )) !== null
    );
  }
}

function emptyVerdict(
  state: 'skipped' | 'unavailable',
): GenerationJudgeVerdict {
  return {
    checkedAt: new Date().toISOString(),
    checks: [],
    state,
    version: 1,
  };
}
