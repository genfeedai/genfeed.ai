import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { buildGenerationJudgeVerdict } from '@api/services/generation-judge/generation-judge-verdict.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { IngredientCategory } from '@genfeedai/contracts';
import type {
  GenerationHarnessReceipt,
  GenerationJudgeVerdict,
} from '@genfeedai/contracts/interfaces';
import { toPrismaJson } from '@genfeedai/prisma';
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

type HarnessJson = Record<string, unknown> &
  Pick<GenerationHarnessReceipt, 'judge' | 'requestedEndFrameId'>;

function readHarness(value: unknown): HarnessJson | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as HarnessJson)
    : null;
}

/**
 * The free judge pass on a finished video (#12701): the same ffprobe
 * inspection as the `video-qa` node, plus bars and gutters and the last frame
 * against the requested end frame. The verdict is written onto the output's
 * generation receipt, so the job result and the asset carry it. It is
 * advisory: nothing is rendered again, and a check that cannot run leaves the
 * verdict `unavailable` and never fails the generation.
 */
@Traced()
@Injectable()
export class GenerationJudgeService {
  private readonly context = { service: GenerationJudgeService.name };

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesClientService,
    private readonly logger: LoggerService,
  ) {}

  /** Judges a generated video once; one that has a verdict or no receipt is left alone. */
  async judge(organizationId: string, ingredientId: string): Promise<void> {
    const row = await this.prisma.ingredient.findFirst({
      where: scopedWhere(organizationId, {
        category: IngredientCategory.VIDEO,
        id: ingredientId,
      }),
    });
    const harness = readHarness(row?.generationHarness);
    if (!row || !harness || harness.judge) return;
    const videoUrl = readIngredientMediaUrl(row);
    if (!videoUrl) return;

    const verdict = await this.inspect(
      organizationId,
      videoUrl,
      await this.endFrameUrl(organizationId, harness.requestedEndFrameId),
      Boolean(harness.requestedEndFrameId),
    );
    await this.prisma.ingredient.updateMany({
      data: { generationHarness: toPrismaJson({ ...harness, judge: verdict }) },
      where: scopedWhere(organizationId, {
        generationHarness: { equals: toPrismaJson(harness) },
        id: ingredientId,
      }),
    });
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

  private async inspect(
    organizationId: string,
    videoUrl: string,
    endFrameUrl: string | undefined,
    isEndFrameRequired: boolean,
  ): Promise<GenerationJudgeVerdict> {
    const checkedAt = new Date().toISOString();
    try {
      const inspection = await this.files.inspectVideoQa({
        blackDurationSeconds: DEFAULT_VIDEO_QA_BLACK_DURATION_SECONDS,
        ...(endFrameUrl ? { endFrameUrl } : {}),
        freezeDurationSeconds: DEFAULT_VIDEO_QA_FREEZE_DURATION_SECONDS,
        isBorderCheckEnabled: true,
        isContactSheetEnabled: false,
        videoUrl,
      });
      const report = buildVideoQaReport({
        contract: {
          loudnessTargetLufs: DEFAULT_VIDEO_QA_LOUDNESS_TARGET_LUFS,
          loudnessToleranceLufs: DEFAULT_VIDEO_QA_LOUDNESS_TOLERANCE_LUFS,
        },
        inspection,
      });
      return buildGenerationJudgeVerdict(
        { ...inspection, isEndFrameRequired },
        report,
        checkedAt,
      );
    } catch (error: unknown) {
      this.logger.warn('Generation judge could not inspect the clip', {
        ...this.context,
        error,
        organizationId,
      });
      return { checkedAt, checks: [], state: 'unavailable', version: 1 };
    }
  }
}
