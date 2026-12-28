import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { CreateVideoDto } from '@api/collections/videos/dto/create-video.dto';
import { SOURCE_VIDEO_CATEGORIES } from '@api/collections/videos/utils/source-video-category.util';
import {
  describeReferenceVideoViolation,
  getProviderVideoInputLimits,
} from '@api/services/generation-brief/provider-video-input-limits';
import {
  IngredientCategory,
  IngredientStatus,
  MetadataExtension,
} from '@genfeedai/contracts';
import type { SourceVideoEdit } from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import { hasSourceVideoEdit, MODEL_KEYS } from '@genfeedai/contracts/constants';
import { traced } from '@libs/tracing/traced';
import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

const storedVideoMetadataSchema = z.object({
  duration: z.number().finite().positive(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  size: z.number().finite().positive(),
  extension: z.string(),
});

const PLAYABLE_STATUSES = [
  IngredientStatus.GENERATED,
  IngredientStatus.VALIDATED,
  IngredientStatus.UPLOADED,
];

/** Muse Video 2 renders whole seconds within this range. */
const MUSE_EDIT_SECONDS = { max: 30, min: 4 };

/**
 * The length an edit is rendered and billed at: its source's, except on Muse
 * Video 2, which takes whole seconds. A valid requested length wins there.
 */
export function sourceVideoEditSeconds(
  model: string,
  sourceSeconds: number,
  requestedSeconds?: number,
): number {
  if (model !== MODEL_KEYS.FAL_META_MUSE_VIDEO_2) return sourceSeconds;
  const { max, min } = MUSE_EDIT_SECONDS;
  return requestedSeconds !== undefined &&
    Number.isInteger(requestedSeconds) &&
    requestedSeconds >= min &&
    requestedSeconds <= max
    ? requestedSeconds
    : Math.min(max, Math.max(min, Math.round(sourceSeconds)));
}

/** Resolve edit authority and billable metadata before enhancement, persistence or credit admission. */
export const resolveSourceVideoEdit = traced(
  'resolveSourceVideoEdit',
  async (
    ingredients: Pick<IngredientsService, 'findOne'>,
    input: {
      organizationId: string;
      brandId: string;
      model: string;
      dto: Pick<
        CreateVideoDto,
        | 'sourceVideoId'
        | 'references'
        | 'referenceUse'
        | 'videoReferences'
        | 'audioReferences'
        | 'audioUrl'
        | 'endFrame'
        | 'isDraft'
        | 'adPreset'
      >;
    },
  ): Promise<{ sourceVideo: SourceVideoEdit; inputDuration: number }> => {
    const { dto, model, organizationId, brandId } = input;
    const limits = getProviderVideoInputLimits(model);
    if (!limits || !hasSourceVideoEdit(model))
      throw new BadRequestException(
        'Source-video editing requires a supported edit model (Kling 4.0, Kling 4.0 Flash, or Muse Video 2).',
      );
    if (!dto.sourceVideoId || !brandId)
      throw new BadRequestException(
        'Choose an owned Library source video and its brand.',
      );
    if (
      dto.endFrame ||
      dto.audioUrl ||
      dto.audioReferences?.length ||
      dto.isDraft ||
      dto.adPreset ||
      (dto.references?.length && dto.referenceUse === 'start_frame')
    ) {
      throw new BadRequestException(
        'Source-video edits cannot use start/end frames, audio overrides, drafts or ad presets. Use references for character/outfit images.',
      );
    }
    const videoIds = [dto.sourceVideoId, ...(dto.videoReferences ?? [])];
    if (
      videoIds.length > limits.referenceVideoCount ||
      new Set(videoIds).size !== videoIds.length
    ) {
      throw new BadRequestException(
        `Use distinct source/reference videos, at most ${limits.referenceVideoCount} in total.`,
      );
    }
    const videos = [];
    for (const id of videoIds) {
      const video = await ingredients.findOne(
        {
          id,
          organizationId,
          brandId,
          isDeleted: false,
          category: { in: [...SOURCE_VIDEO_CATEGORIES] },
          status: { in: PLAYABLE_STATUSES },
        },
        [
          {
            path: 'metadata',
            select: ['duration', 'width', 'height', 'size', 'extension'],
          },
        ],
      );
      const parsedMetadata = storedVideoMetadataSchema.safeParse(
        video?.metadata,
      );
      if (!video?.s3Key || !parsedMetadata.success) {
        throw new BadRequestException(
          'Choose a playable Library video owned by this organization and brand with known duration, dimensions and file size.',
        );
      }
      const metadata = parsedMetadata.data;
      if (
        metadata.extension !== MetadataExtension.MP4 &&
        metadata.extension !== MetadataExtension.MOV
      )
        throw new BadRequestException(
          'Source and reference videos must be MP4 or MOV.',
        );
      const violation = describeReferenceVideoViolation(limits, {
        bytes: metadata.size,
        seconds: metadata.duration,
        width: metadata.width,
        height: metadata.height,
      });
      if (violation) throw new BadRequestException(violation);
      videos.push({
        assetId: id,
        durationSeconds: metadata.duration,
        width: metadata.width,
        height: metadata.height,
      });
    }
    const inputDuration = videos.reduce(
      (sum, video) => sum + video.durationSeconds,
      0,
    );
    if (
      inputDuration >
      (limits.referenceVideosTotalSeconds ?? limits.clipSeconds.max)
    )
      throw new BadRequestException(
        `Input videos must total at most ${limits.referenceVideosTotalSeconds ?? limits.clipSeconds.max} seconds.`,
      );
    for (const id of dto.references ?? []) {
      const image = await ingredients.findOne({
        id,
        organizationId,
        brandId,
        isDeleted: false,
        category: IngredientCategory.IMAGE,
        status: { in: PLAYABLE_STATUSES },
      });
      if (!image?.s3Key)
        throw new BadRequestException(
          'Edit identity references must be playable Library images owned by this organization and brand.',
        );
    }
    const sourceVideo = videos[0];
    if (!sourceVideo) throw new BadRequestException('Choose a source video.');
    return { sourceVideo, inputDuration };
  },
);
