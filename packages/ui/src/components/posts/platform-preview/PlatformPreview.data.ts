import {
  CredentialPlatform,
  formatPlatformLabel,
  IngredientCategory,
  parsePlatform,
  TargetValidationState,
} from '@genfeedai/contracts';
import {
  type ChannelCapability,
  type ChannelMediaKind,
  type ChannelTargetValidationResult,
  getCaptionCeiling,
  getChannelCapability,
  measurePlatformText,
  validateChannelTargetSettings,
} from '@genfeedai/contracts/api-types/contracts';
import { validateTikTokTarget } from '@genfeedai/contracts/api-types/contracts/tiktok-publishing.contract';
import type { IIngredient, IPost } from '@genfeedai/contracts/interfaces';
import { formatMinutesSeconds } from '@genfeedai/helpers/formatting/duration/duration.helper';
import { stripHtmlToPlainText } from '@genfeedai/helpers/security/strip-html.helper';

import type {
  CaptionPreviewState,
  PlatformPreviewMedia,
  PlatformPreviewTarget,
  PlatformPreviewThreadSegment,
  ResolvedPlatformPreviewTarget,
} from '@genfeedai/props/components/platform-preview.props';

export const DEFAULT_PLATFORM_PREVIEW_AUTHOR_NAME = 'Your Account';
export const DEFAULT_PLATFORM_PREVIEW_AUTHOR_HANDLE = 'youraccount';

/**
 * Aliases such as `x` and `meta` reach the preview from stored drafts and MCP
 * payloads. `parsePlatform` is the shared canonicaliser, so routing, capability
 * lookup, and validation all agree on which channel is being previewed.
 * `CredentialPlatform` is a re-export of `Platform`, so no widening is needed.
 */
export function resolvePreviewPlatform(
  platform: CredentialPlatform | string,
): CredentialPlatform | undefined {
  return parsePlatform(platform);
}

/** Caption length as the channel counts it, the same count validation and publishing use. */
export function countPreviewCharacters(
  text: string,
  platform: CredentialPlatform | string,
): number {
  return measurePlatformText(text, platform);
}

/** The longest prefix of `characters` the channel still counts within `ceiling`. */
function cutToCeiling(
  characters: string[],
  platform: CredentialPlatform | string,
  ceiling: number,
): string {
  let low = 0;
  let high = Math.min(characters.length, ceiling);
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (
      measurePlatformText(characters.slice(0, middle).join(''), platform) <=
      ceiling
    ) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return characters.slice(0, low).join('');
}

/**
 * Count state for the preview. `maxLength` is the standard length the counter
 * shows; `ceiling` is the longest caption the channel accepts (X long posts).
 * Only a caption past the ceiling is over the limit and cut in the preview.
 * Lengths are counted the way the channel counts them (weighted on X).
 */
export function getCaptionPreviewState(
  caption: string,
  platform: CredentialPlatform | string,
  maxLength?: number,
  ceiling: number | undefined = maxLength,
): CaptionPreviewState {
  const count = measurePlatformText(caption, platform);

  if (!ceiling || count <= ceiling) {
    return {
      ceiling,
      count,
      isOverLimit: false,
      maxLength,
      previewText: caption,
    };
  }

  return {
    ceiling,
    count,
    isOverLimit: true,
    maxLength,
    previewText: `${cutToCeiling(Array.from(caption), platform, ceiling)}...`,
  };
}

export function resolvePlatformPreviewTarget(
  target: PlatformPreviewTarget,
): ResolvedPlatformPreviewTarget {
  const resolvedPlatform = resolvePreviewPlatform(target.platform);
  const capability =
    target.capability ??
    getChannelCapability(resolvedPlatform ?? target.platform);
  const media = target.media ?? [];
  // A draft with no channel previews on the generic layout. There is nothing
  // to validate yet: the channel validator would refuse the placeholder
  // platform as unsupported and show a blocker the creator cannot act on.
  const previewValidation =
    target.validation ??
    (target.platform === UNASSIGNED_PREVIEW_PLATFORM
      ? buildNeutralValidation(target.platform)
      : validatePreviewTarget(target, capability, media));
  const isPrivacyUnchecked =
    !target.validation &&
    previewValidation.errors.length === 0 &&
    isTikTokPrivacyUnchecked(target, resolvedPlatform);
  const validation =
    (isPrivacyUnchecked ? target.bookingValidation : undefined) ??
    previewValidation;
  const threadSegments =
    target.threadSegments && target.threadSegments.length > 0
      ? target.threadSegments
      : [{ caption: target.caption, id: 'post-1', label: 'Post' }];

  // The card shows the first post; the rest of the thread replies under it.
  const caption = threadSegments[0]?.caption ?? target.caption;

  return {
    ...target,
    capability,
    caption,
    captionState: {
      ...getCaptionPreviewState(
        caption,
        resolvedPlatform ?? target.platform,
        capability?.caption.maxLength,
        capability ? getCaptionCeiling(capability.caption) : undefined,
      ),
      isThreadPost: threadSegments.length > 1,
    },
    isPrivacyUnchecked,
    media,
    platformLabel:
      capability?.label ??
      formatPlatformLabel(target.platform) ??
      String(target.platform),
    threadSegments,
    validation,
  };
}

/** One reply of the thread as a target of its own, for the shared post parts. */
export function resolveThreadReply(
  target: ResolvedPlatformPreviewTarget,
  segment: PlatformPreviewThreadSegment,
): ResolvedPlatformPreviewTarget {
  return {
    ...target,
    caption: segment.caption,
    captionState: {
      ...getCaptionPreviewState(
        segment.caption,
        resolvePreviewPlatform(target.platform) ?? target.platform,
        target.capability?.caption.maxLength,
        target.capability
          ? getCaptionCeiling(target.capability.caption)
          : undefined,
      ),
      isThreadPost: true,
    },
    firstComment: undefined,
    linkPreview: segment.linkPreview,
    media: segment.media ?? [],
    threadSegments: [segment],
  };
}

function buildNeutralValidation(
  platform: CredentialPlatform | string,
): ChannelTargetValidationResult {
  return {
    errors: [],
    platform,
    valid: true,
    validationState: TargetValidationState.VALID,
    warnings: [],
  };
}

/**
 * The preview was not given the account's TikTok privacy levels, and the post
 * depends on them. Null is an answer: the caller asked, and the validation
 * already warns.
 */
function isTikTokPrivacyUnchecked(
  target: PlatformPreviewTarget,
  platform: CredentialPlatform | undefined,
): boolean {
  return (
    platform === CredentialPlatform.TIKTOK &&
    target.tiktokPrivacyOptions === undefined &&
    validateTikTokTarget({
      publishMode: target.publishMode,
      settings: target.settings,
      tiktokPrivacyOptions: null,
    }).warnings.length > 0
  );
}

function validatePreviewTarget(
  target: PlatformPreviewTarget,
  capability: ChannelCapability | undefined,
  media: PlatformPreviewMedia[],
): ChannelTargetValidationResult {
  // `isAnimated` travels with the payload so the shared catalog — not the
  // preview — decides which channels flatten animation.
  const toMediaPayload = (items: PlatformPreviewMedia[]) =>
    items.map((item) => ({
      id: item.id,
      isAnimated: item.isAnimated,
      kind: item.kind,
    }));
  const platform = resolvePreviewPlatform(target.platform) ?? target.platform;

  if (!target.threadSegments || target.threadSegments.length <= 1) {
    return validateChannelTargetSettings({
      caption: target.caption,
      media: toMediaPayload(media),
      platform,
      publishMode: target.publishMode,
      settings: target.settings,
      tiktokPrivacyOptions: target.tiktokPrivacyOptions,
    });
  }

  const segmentResults = target.threadSegments.map((segment) =>
    validateChannelTargetSettings({
      caption: segment.caption,
      media: toMediaPayload(segment.media ?? media),
      platform,
      publishMode: target.publishMode,
      settings: target.settings,
      tiktokPrivacyOptions: target.tiktokPrivacyOptions,
    }),
  );
  const errors = segmentResults.flatMap((result, index) =>
    result.errors.map((issue) => ({
      ...issue,
      field: `threadSegments.${index}.${issue.field ?? 'caption'}`,
      message: `Post ${index + 1}: ${issue.message}`,
    })),
  );
  const warnings = segmentResults.flatMap((result, index) =>
    result.warnings.map((issue) => ({
      ...issue,
      field: `threadSegments.${index}.${issue.field ?? 'caption'}`,
      message: `Post ${index + 1}: ${issue.message}`,
    })),
  );

  return {
    capability,
    errors,
    platform,
    valid: errors.length === 0,
    validationState:
      errors.length > 0
        ? TargetValidationState.INVALID
        : warnings.length > 0
          ? TargetValidationState.WARNING
          : TargetValidationState.VALID,
    warnings,
  };
}

/**
 * Stable key for tab selection and identity comparison. Aliases collapse onto
 * their canonical platform so `x` and `twitter` are never two tabs.
 */
export function getPlatformKey(platform: CredentialPlatform | string): string {
  return (
    resolvePreviewPlatform(platform) ?? String(platform).trim().toLowerCase()
  );
}

function inferMediaKind(ingredient: IIngredient): ChannelMediaKind {
  if (
    ingredient.category === IngredientCategory.VIDEO ||
    ingredient.category === IngredientCategory.VIDEO_EDIT
  ) {
    return 'video';
  }

  if (ingredient.category === IngredientCategory.DOCUMENT) {
    return 'document';
  }

  return 'image';
}

export function buildMediaFromIngredients(
  ingredients: IIngredient[] | undefined,
): PlatformPreviewMedia[] {
  return (ingredients ?? []).map((ingredient, index) => ({
    alt:
      ingredient.metadataLabel ??
      ingredient.metadataDescription ??
      `Media ${index + 1}`,
    durationLabel:
      ingredient.metadataDuration && ingredient.metadataDuration > 0
        ? formatMinutesSeconds(ingredient.metadataDuration)
        : undefined,
    height: ingredient.metadataHeight,
    id: ingredient.id ?? `media-${index}`,
    isAnimated: ingredient.category === IngredientCategory.GIF,
    kind: inferMediaKind(ingredient),
    thumbnailUrl: ingredient.thumbnailUrl,
    url: ingredient.ingredientUrl,
    width: ingredient.metadataWidth,
  }));
}

/** Preview platform of a post that has no channel yet: the generic layout. */
export const UNASSIGNED_PREVIEW_PLATFORM = 'social';

export function buildPostTargets(
  post: IPost,
  accountName: string,
  accountHandle: string,
): PlatformPreviewTarget[] {
  // A draft that names no channel is not targeted anywhere. Fanning it out to
  // every productized platform showed a row of unconnected "Your Account"
  // targets and made the draft look scheduled everywhere.
  const platforms = [post.platform || UNASSIGNED_PREVIEW_PLATFORM];
  const media = buildMediaFromIngredients(post.ingredients);
  const children = post.children ?? [];

  return platforms.map((platform) => ({
    author: {
      avatarUrl: post.credential?.externalAvatar ?? undefined,
      handle: post.credential?.externalHandle || accountHandle,
      name:
        post.credential?.externalName || post.credential?.label || accountName,
    },
    caption: stripHtmlToPlainText(post.description),
    media,
    platform,
    settings: post.targetSettings ?? undefined,
    threadSegments:
      children.length > 0
        ? [
            {
              caption: stripHtmlToPlainText(post.description),
              id: post.id ?? 'post-1',
              label: 'Post 1',
            },
            ...children.map((child, index) => ({
              caption: stripHtmlToPlainText(child.description),
              id: child.id ?? `reply-${index + 1}`,
              label: `Post ${index + 2}`,
            })),
          ]
        : undefined,
    title: post.label,
  }));
}
