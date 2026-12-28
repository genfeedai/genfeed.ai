import {
  readGenerationHarness,
  updateGenerationHarness,
} from '@api/collections/ingredients/utils/generation-harness-update.util';
import { ServerFunnelCaptureService } from '@api/services/analytics/server-funnel-capture.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import {
  buildImageVerdict,
  buildVoiceVerdict,
  isSilentReport,
} from '@api/services/generation-judge/generation-judge-media.util';
import { buildGenerationJudgeVerdict } from '@api/services/generation-judge/generation-judge-verdict.util';
import { MediaVendorCostLedgerService } from '@api/services/media-vendor-cost/media-vendor-cost-ledger.service';
import { TRANSCRIPTION_RESERVE_MICROS_PER_MINUTE } from '@api/services/output-check/output-check.constants';
import { OutputCheckBudgetService } from '@api/services/output-check/output-check-budget.service';
import { WhisperService } from '@api/services/whisper/whisper.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { IngredientCategory } from '@genfeedai/contracts';
import { OUTPUT_CHECKED_EVENT } from '@genfeedai/contracts/constants';
import { srtToText } from '@genfeedai/contracts/constants/ad-dialogue-diff';
import { TRANSCRIPTION_MODEL_KEY } from '@genfeedai/contracts/constants/system-model-pins.constant';
import type {
  GenerationJudgeVerdict,
  GenerationRequestedMedia,
} from '@genfeedai/contracts/interfaces';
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

const KINDS = {
  [IngredientCategory.AVATAR]: 'clip',
  [IngredientCategory.IMAGE]: 'image',
  [IngredientCategory.VIDEO]: 'clip',
  [IngredientCategory.VOICE]: 'voice',
} as const;
type JudgedCategory = keyof typeof KINDS;

interface JudgedFile {
  brandId: string | null;
  category: JudgedCategory;
  endFrameId: string | undefined;
  id: string;
  organizationId: string;
  requested: GenerationRequestedMedia | undefined;
  s3Key: string | null;
  /** What a voice was given to say. */
  script: string | undefined;
  url: string;
}

function isJudgedCategory(category: string): category is JudgedCategory {
  return category in KINDS;
}

/**
 * The check on each finished image, voice or clip (#12701). The verdict is
 * written onto the output's generation receipt, so the job result and the asset
 * carry it. It is advisory: nothing is made again, and a check that cannot run
 * leaves the verdict `unavailable` and never fails the generation. Only the
 * transcription of a voice costs money; Genfeed pays it inside a daily cap.
 */
@Traced()
@Injectable()
export class GenerationJudgeService {
  private readonly context = { service: GenerationJudgeService.name };

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesClientService,
    private readonly whisper: WhisperService,
    private readonly budget: OutputCheckBudgetService,
    private readonly costLedger: MediaVendorCostLedgerService,
    private readonly analytics: ServerFunnelCaptureService,
    private readonly logger: LoggerService,
  ) {}

  /** Judges a finished file once; one that has a verdict or no receipt is left alone. */
  async judge(organizationId: string, ingredientId: string): Promise<void> {
    const row = await this.prisma.ingredient.findFirst({
      where: scopedWhere(organizationId, {
        category: { in: Object.keys(KINDS) as JudgedCategory[] },
        id: ingredientId,
      }),
    });
    const harness = readGenerationHarness(row?.generationHarness);
    if (!row || !harness || harness.judge) return;
    if (!isJudgedCategory(row.category)) return;
    const url = readIngredientMediaUrl(row);
    if (!url) return;

    const verdict = (await this.isEnabled(organizationId))
      ? await this.inspect({
          brandId: row.brandId,
          category: row.category,
          endFrameId: harness.requestedEndFrameId,
          id: ingredientId,
          organizationId,
          requested: harness.requestedMedia,
          s3Key: row.s3Key,
          script: harness.enhancedPrompt,
          url,
        })
      : {
          checkedAt: new Date().toISOString(),
          checks: [],
          state: 'skipped' as const,
          version: 1 as const,
        };
    const written = await updateGenerationHarness(
      this.prisma,
      organizationId,
      ingredientId,
      (current) => (current.judge ? null : { ...current, judge: verdict }),
    );
    if (written)
      this.record(
        KINDS[row.category],
        organizationId,
        row.userId ?? organizationId,
        verdict,
      );
  }

  private async isEnabled(organizationId: string): Promise<boolean> {
    const settings = await this.prisma.organizationSetting.findFirst({
      select: { isVerifyIngredientEnabled: true },
      where: { organizationId },
    });
    return settings?.isVerifyIngredientEnabled ?? true;
  }

  private async endFrameUrl(
    organizationId: string,
    endFrameId: string | undefined,
  ): Promise<string | undefined> {
    if (!endFrameId) return undefined;
    const frame = await this.prisma.ingredient.findFirst({
      where: scopedWhere(organizationId, {
        category: IngredientCategory.IMAGE,
        id: endFrameId,
      }),
    });
    return readIngredientMediaUrl(frame);
  }

  private async inspect(file: JudgedFile): Promise<GenerationJudgeVerdict> {
    const checkedAt = new Date().toISOString();
    const { organizationId } = file;
    const kind = KINDS[file.category];
    try {
      const endFrameUrl =
        kind === 'clip'
          ? await this.endFrameUrl(organizationId, file.endFrameId)
          : undefined;
      const inspection = await this.files.inspectVideoQa({
        blackDurationSeconds: DEFAULT_VIDEO_QA_BLACK_DURATION_SECONDS,
        ...(endFrameUrl ? { endFrameUrl } : {}),
        freezeDurationSeconds: DEFAULT_VIDEO_QA_FREEZE_DURATION_SECONDS,
        isBorderCheckEnabled: kind === 'clip',
        isContactSheetEnabled: false,
        ...(kind === 'image' ? { isStill: true } : {}),
        videoUrl: file.url,
      });
      const report = buildVideoQaReport({
        contract: {
          loudnessTargetLufs: DEFAULT_VIDEO_QA_LOUDNESS_TARGET_LUFS,
          loudnessToleranceLufs: DEFAULT_VIDEO_QA_LOUDNESS_TOLERANCE_LUFS,
        },
        inspection,
      });
      if (kind === 'voice') {
        const canBeHeard =
          report.streams.some((stream) => stream.codecType === 'audio') &&
          !isSilentReport(report);
        return buildVoiceVerdict(
          report,
          inspection.decodeOk,
          file.script && canBeHeard
            ? {
                script: file.script,
                transcript: await this.transcribe(
                  file,
                  report.durationSeconds ?? 0,
                ),
              }
            : undefined,
          checkedAt,
        );
      }
      const { requested } = file;
      return kind === 'image'
        ? buildImageVerdict(inspection.detectLog, report, requested, checkedAt)
        : buildGenerationJudgeVerdict(
            {
              ...inspection,
              isEndFrameRequired: Boolean(file.endFrameId),
              requested,
            },
            report,
            checkedAt,
          );
    } catch (error: unknown) {
      this.logger.warn('Generation judge could not inspect the file', {
        ...this.context,
        error,
        organizationId,
      });
      return { checkedAt, checks: [], state: 'unavailable', version: 1 };
    }
  }

  /** What the voice says; null when today's money is used up or it failed. */
  private async transcribe(
    file: JudgedFile,
    seconds: number,
  ): Promise<string | null> {
    const { id, organizationId, s3Key } = file;
    const reservation = await this.budget.reserve(
      organizationId,
      Math.max(1, Math.ceil(seconds / 60)) *
        TRANSCRIPTION_RESERVE_MICROS_PER_MINUTE,
    );
    if (!reservation) return null;
    try {
      const srt = await this.whisper.generateCaptions(
        id,
        { s3Key },
        organizationId,
      );
      await this.recordSpend(file, seconds);
      return srtToText(srt);
    } catch (error: unknown) {
      this.logger.warn('A voice could not be compared with its script', {
        ...this.context,
        error,
        ingredientId: id,
        organizationId,
      });
      return null;
    }
  }

  /** The provider reports no price per call, so the row keeps the length. */
  private async recordSpend(
    { brandId, id, organizationId }: JudgedFile,
    seconds: number,
  ): Promise<void> {
    try {
      await this.costLedger.record({
        brandId,
        category: 'voice-check-transcription',
        costEvidence: 'unknown',
        ingredientId: id,
        isByok: false,
        model: TRANSCRIPTION_MODEL_KEY,
        organizationId,
        pricingType: 'per-second',
        provider: 'replicate',
        units: seconds,
        vendorCostMicros: 0,
      });
    } catch (error: unknown) {
      this.logger.warn('The cost of a voice check was not recorded', {
        ...this.context,
        error,
        ingredientId: id,
        organizationId,
      });
    }
  }

  private record(
    kind: (typeof KINDS)[JudgedCategory],
    organizationId: string,
    distinctId: string,
    verdict: GenerationJudgeVerdict,
  ): void {
    void this.analytics
      .capture({
        distinctId,
        event: OUTPUT_CHECKED_EVENT,
        organizationId,
        properties: {
          failure_codes: verdict.checks
            .filter((check) => check.passed === false)
            .map((check) => check.code),
          is_broken: verdict.isBroken === true,
          kind,
          mode: 'observe',
          organization_id: organizationId,
          state: verdict.state,
        },
      })
      .catch(() => undefined);
  }
}
