import {
  ActivityKey,
  ActivitySource,
  IngredientCategory,
  MetadataExtension,
} from '@genfeedai/contracts';

export interface ActivityRouting {
  activityKey: ActivityKey;
  processingKey: ActivityKey;
  activitySource: ActivitySource;
}

export interface ActivityRoutingInput {
  category: IngredientCategory | string;
  isReframe?: boolean;
  isUpscale?: boolean;
  metadataExtension?: MetadataExtension | string;
}

/**
 * Determines ActivityKey, processingKey, and ActivitySource from category + transformations.
 * Replaces duplicated inline routing logic in webhooks.service.ts.
 */
export function getActivityRouting(
  input: ActivityRoutingInput,
): ActivityRouting | null {
  const { category, isReframe, isUpscale, metadataExtension } = input;
  // Webhook payloads carry free-form lowercase categories ('video',
  // 'avatar-video'); the enums are SCREAMING Prisma labels. Normalize once.
  const categoryStr = String(category).toUpperCase();

  const isVideo =
    categoryStr === String(IngredientCategory.VIDEO) ||
    categoryStr === String(IngredientCategory.AVATAR) ||
    (categoryStr === 'AVATAR-VIDEO' &&
      String(metadataExtension).toUpperCase() === MetadataExtension.MP4);

  if (isVideo) {
    if (isReframe) {
      return {
        activityKey: ActivityKey.VIDEO_REFRAME_COMPLETED,
        activitySource: ActivitySource.VIDEO_REFRAME,
        processingKey: ActivityKey.VIDEO_REFRAME_PROCESSING,
      };
    }
    if (isUpscale) {
      return {
        activityKey: ActivityKey.VIDEO_UPSCALE_COMPLETED,
        activitySource: ActivitySource.VIDEO_UPSCALE,
        processingKey: ActivityKey.VIDEO_UPSCALE_PROCESSING,
      };
    }
    return {
      activityKey: ActivityKey.VIDEO_GENERATED,
      activitySource: ActivitySource.VIDEO_GENERATION,
      processingKey: ActivityKey.VIDEO_PROCESSING,
    };
  }

  if (categoryStr === String(IngredientCategory.IMAGE)) {
    if (isReframe) {
      return {
        activityKey: ActivityKey.IMAGE_REFRAME_COMPLETED,
        activitySource: ActivitySource.IMAGE_REFRAME,
        processingKey: ActivityKey.IMAGE_REFRAME_PROCESSING,
      };
    }
    if (isUpscale) {
      return {
        activityKey: ActivityKey.IMAGE_UPSCALE_COMPLETED,
        activitySource: ActivitySource.IMAGE_UPSCALE,
        processingKey: ActivityKey.IMAGE_UPSCALE_PROCESSING,
      };
    }
    return {
      activityKey: ActivityKey.IMAGE_GENERATED,
      activitySource: ActivitySource.IMAGE_GENERATION,
      processingKey: ActivityKey.IMAGE_PROCESSING,
    };
  }

  if (categoryStr === String(IngredientCategory.MUSIC)) {
    return {
      activityKey: ActivityKey.MUSIC_GENERATED,
      activitySource: ActivitySource.MUSIC_GENERATION,
      processingKey: ActivityKey.MUSIC_PROCESSING,
    };
  }

  if (categoryStr === String(IngredientCategory.VOICE)) {
    return {
      activityKey: ActivityKey.VOICE_GENERATED,
      activitySource: ActivitySource.VOICE_GENERATION,
      processingKey: ActivityKey.VOICE_PROCESSING,
    };
  }
  return null;
}

const FAILED_KEYS: Partial<Record<ActivityKey, ActivityKey>> = {
  [ActivityKey.IMAGE_PROCESSING]: ActivityKey.IMAGE_FAILED,
  [ActivityKey.IMAGE_REFRAME_PROCESSING]: ActivityKey.IMAGE_REFRAME_FAILED,
  [ActivityKey.IMAGE_UPSCALE_PROCESSING]: ActivityKey.IMAGE_UPSCALE_FAILED,
  [ActivityKey.MUSIC_PROCESSING]: ActivityKey.MUSIC_FAILED,
  [ActivityKey.VIDEO_PROCESSING]: ActivityKey.VIDEO_FAILED,
  [ActivityKey.VIDEO_REFRAME_PROCESSING]: ActivityKey.VIDEO_REFRAME_FAILED,
  [ActivityKey.VIDEO_UPSCALE_PROCESSING]: ActivityKey.VIDEO_UPSCALE_FAILED,
  [ActivityKey.VOICE_PROCESSING]: ActivityKey.VOICE_FAILED,
};

/** The key a generation's row gets when it fails; a failed row keeps its own. */
export function getFailedActivityKey(key: ActivityKey): ActivityKey {
  return FAILED_KEYS[key] ?? key;
}

/** Same as {@link getActivityRouting}, for a generation that failed. */
export function getFailureActivityRouting(
  input: ActivityRoutingInput,
): ActivityRouting | null {
  const routing = getActivityRouting(input);
  return (
    routing && {
      ...routing,
      activityKey: getFailedActivityKey(routing.processingKey),
    }
  );
}
