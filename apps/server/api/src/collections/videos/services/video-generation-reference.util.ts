import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { assertMinimaxH3ReferenceDurations } from '@api/collections/videos/services/minimax-h3-reference.util';
import { assertReplicateVideoReference } from '@api/collections/videos/services/seedance-reference-evidence.util';
import {
  SOURCE_VIDEO_CATEGORIES,
  sourceVideoStorageType,
} from '@api/collections/videos/utils/source-video-category.util';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import {
  describeFrameImageViolation,
  describeReferenceVideoViolation,
  type ProviderVideoInputLimits,
} from '@api/services/generation-brief/provider-video-input-limits';
import { presignNamedProviderVideoSource } from '@api/services/media-urls/provider-video-source.util';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import type { ConfigService } from '@libs/config/config.service';
import { traced } from '@libs/tracing/traced';
import { HttpException, HttpStatus } from '@nestjs/common';

async function resolveStoredAudioReference(
  ingredients: Pick<IngredientsService, 'findOne'>,
  files: Pick<FilesClientService, 'getPresignedDownloadUrlForObjectKey'>,
  referenceId: string,
  organizationId: string,
) {
  const ingredient = await ingredients.findOne(
    {
      id: referenceId,
      organizationId,
      isDeleted: false,
      category: {
        in: [
          IngredientCategory.AUDIO,
          IngredientCategory.VOICE,
          IngredientCategory.MUSIC,
        ],
      },
      status: {
        in: [
          IngredientStatus.GENERATED,
          IngredientStatus.VALIDATED,
          IngredientStatus.UPLOADED,
        ],
      },
    },
    [{ path: 'metadata', select: ['duration'] }],
  );
  const duration = ingredient?.metadata?.duration;
  if (!ingredient?.s3Key || typeof duration !== 'number') {
    throw new HttpException(
      'Choose stored, playable audio with a known duration from this organization',
      HttpStatus.BAD_REQUEST,
    );
  }
  assertMinimaxH3ReferenceDurations([duration], 'audio');
  return {
    duration,
    url: await files.getPresignedDownloadUrlForObjectKey(ingredient.s3Key),
  };
}

const HTTP_URL_PATTERN = /^https?:\/\//i;

/**
 * Rejects a stored start or end frame whose size the provider refuses, before
 * any hold. A URL, an image of another organization or an image with no
 * recorded size passes: the provider then answers for it.
 */
export const assertStoredFrameImageSize = traced(
  'assertStoredFrameImageSize',
  async (
    ingredients: Pick<IngredientsService, 'findOne'>,
    referenceId: string,
    organizationId: string,
    limits: ProviderVideoInputLimits,
    role: string,
  ): Promise<void> => {
    if (HTTP_URL_PATTERN.test(referenceId)) return;
    const ingredient = await ingredients.findOne(
      {
        category: IngredientCategory.IMAGE,
        id: referenceId,
        isDeleted: false,
        organizationId,
      },
      [{ path: 'metadata', select: ['width', 'height'] }],
    );
    const violation = describeFrameImageViolation(
      limits,
      {
        height: ingredient?.metadata?.height,
        width: ingredient?.metadata?.width,
      },
      role,
    );
    if (violation) {
      throw new HttpException(
        { detail: violation, title: 'Invalid frame image' },
        HttpStatus.BAD_REQUEST,
      );
    }
  },
);

export interface StoredVideoReferenceOptions {
  /** The provider's published limits; a reference outside them is rejected with the fix. */
  limits?: ProviderVideoInputLimits;
  /** Longest reference the provider accepts; defaults to 10 seconds. */
  maxSeconds?: number;
  /** Shortest reference the provider accepts; defaults to 3 seconds. */
  minSeconds?: number;
  /** The provider reads the container from the URL path, so it needs an `.mp4` name. */
  namedSource?: boolean;
}

export async function resolveStoredVideoReference(
  ingredients: Pick<IngredientsService, 'findOne'>,
  files: Pick<
    FilesClientService,
    | 'copyInS3'
    | 'getPresignedDownloadUrlForObjectKey'
    | 'getPresignedDownloadUrl'
  >,
  config: Pick<ConfigService, 'isAuthorizedMediaDeliveryEnabled'>,
  referenceId: string,
  organizationId: string,
  role: string,
  options: StoredVideoReferenceOptions = {},
): Promise<{ duration: number; url: string }> {
  const ingredient = await ingredients.findOne(
    {
      category: { in: [...SOURCE_VIDEO_CATEGORIES] },
      id: referenceId,
      isDeleted: false,
      organizationId,
    },
    [{ path: 'metadata', select: ['duration', 'width', 'height'] }],
  );
  if (!ingredient?.id) {
    throw new HttpException(
      {
        detail: `Could not resolve a stored video for the ${role} reference`,
        title: 'Generation brief reference resolution failed',
      },
      HttpStatus.BAD_REQUEST,
    );
  }
  const storageType = sourceVideoStorageType(ingredient.category);
  const duration = ingredient.metadata?.duration;
  assertReplicateVideoReference(
    duration,
    Boolean(ingredient.s3Key),
    config.isAuthorizedMediaDeliveryEnabled,
    role,
    options.limits?.referenceVideoSeconds.max ?? options.maxSeconds,
    options.minSeconds,
  );
  const violation = options.limits
    ? describeReferenceVideoViolation(options.limits, {
        height: ingredient.metadata?.height,
        seconds: duration,
        width: ingredient.metadata?.width,
      })
    : undefined;
  if (violation) {
    throw new HttpException(
      { detail: violation, title: 'Invalid video reference' },
      HttpStatus.BAD_REQUEST,
    );
  }
  if (options.namedSource) {
    return {
      duration,
      url: await presignNamedProviderVideoSource(files, {
        id: String(ingredient.id),
        objectKey: config.isAuthorizedMediaDeliveryEnabled
          ? ingredient.s3Key
          : null,
        storageKey: String(ingredient.id),
        storageType,
      }),
    };
  }
  return {
    duration,
    url:
      config.isAuthorizedMediaDeliveryEnabled && ingredient.s3Key
        ? await files.getPresignedDownloadUrlForObjectKey(ingredient.s3Key)
        : await files.getPresignedDownloadUrl(
            String(ingredient.id),
            storageType,
          ),
  };
}

/** Resolve narration authority and duration before prompt enhancement or output admission. */
export async function resolveStoredAudioReferences(
  ingredients: Pick<IngredientsService, 'findOne'>,
  files: Pick<FilesClientService, 'getPresignedDownloadUrlForObjectKey'>,
  organizationId: string,
  ids: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const references = await Promise.all(
    ids.map((id) =>
      resolveStoredAudioReference(ingredients, files, id, organizationId),
    ),
  );
  assertMinimaxH3ReferenceDurations(
    references.map((reference) => reference.duration),
    'audio',
  );
  return new Map(ids.map((id, index) => [id, references[index].url]));
}

export function resolveCompiledAudioReferences(
  ids: readonly unknown[],
  urls: ReadonlyMap<string, string>,
): string[] {
  return ids.map((id) => {
    const url = typeof id === 'string' ? urls.get(id) : undefined;
    if (!url)
      throw new HttpException(
        'Audio reference authority is missing',
        HttpStatus.BAD_REQUEST,
      );
    return url;
  });
}
