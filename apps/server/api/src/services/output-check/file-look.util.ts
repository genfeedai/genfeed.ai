import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type {
  VideoQaInspection,
  VideoQaInspectionParams,
} from '@api/services/files-microservice/client/video-qa-inspection.types';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { IngredientCategory } from '@genfeedai/contracts';
import type { VideoQaReport } from '@genfeedai/contracts/types';
import {
  buildVideoQaReport,
  DEFAULT_VIDEO_QA_BLACK_DURATION_SECONDS,
  DEFAULT_VIDEO_QA_FREEZE_DURATION_SECONDS,
  DEFAULT_VIDEO_QA_LOUDNESS_TARGET_LUFS,
  DEFAULT_VIDEO_QA_LOUDNESS_TOLERANCE_LUFS,
} from '@genfeedai/workflows/video-qa';
import { readIngredientMediaUrl } from '@libs/media/media-url.util';
import { traced } from '@libs/tracing/traced';

export interface FileLook {
  inspection: VideoQaInspection;
  report: VideoQaReport;
}

/**
 * Looks at one file with ffmpeg on Genfeed's own servers: no model, no
 * provider and no cost. It throws when the file could not be fetched or read.
 */
export const lookAtFile = traced(
  'lookAtFile',
  async (
    files: Pick<FilesClientService, 'inspectVideoQa'>,
    params: Pick<
      VideoQaInspectionParams,
      | 'endFrameUrl'
      | 'isAudio'
      | 'isBorderCheckEnabled'
      | 'isStill'
      | 'shots'
      | 'videoUrl'
    >,
  ): Promise<FileLook> => {
    const inspection = await files.inspectVideoQa({
      blackDurationSeconds: DEFAULT_VIDEO_QA_BLACK_DURATION_SECONDS,
      freezeDurationSeconds: DEFAULT_VIDEO_QA_FREEZE_DURATION_SECONDS,
      isContactSheetEnabled: false,
      ...params,
    });
    return {
      inspection,
      report: buildVideoQaReport({
        contract: {
          loudnessTargetLufs: DEFAULT_VIDEO_QA_LOUDNESS_TARGET_LUFS,
          loudnessToleranceLufs: DEFAULT_VIDEO_QA_LOUDNESS_TOLERANCE_LUFS,
        },
        inspection,
      }),
    };
  },
);

/** The image the request asked a clip to end on. */
export const findEndFrameUrl = traced(
  'findEndFrameUrl',
  async (
    prisma: Pick<PrismaService, 'ingredient'>,
    organizationId: string,
    endFrameId: string | undefined,
  ): Promise<string | undefined> => {
    if (!endFrameId) return undefined;
    const frame = await prisma.ingredient.findFirst({
      where: scopedWhere(organizationId, {
        category: IngredientCategory.IMAGE,
        id: endFrameId,
      }),
    });
    return readIngredientMediaUrl(frame);
  },
);
