import {
  IngredientCategory,
  Platform,
  PostVisibility,
  ReleaseAttachmentKind,
  ReleaseTargetSource,
  TargetAnalyticsCapability,
  TargetAnalyticsCollectionState,
  TargetAnalyticsFreshness,
  TargetExecutionState,
  TargetValidationState,
} from '@genfeedai/contracts';
import { isXArticleTargetSettings } from '@genfeedai/contracts/api-types/contracts';
import { withInstagramPlacement } from '@genfeedai/contracts/api-types/contracts/instagram-publishing.contract';
import {
  displayedYouTubeAudience,
  isProviderDraftDelivered,
} from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type {
  ICredential,
  IPost,
  IReleaseMediaReference,
} from '@genfeedai/contracts/interfaces';
import { stripHtmlToPlainText } from '@helpers/security/strip-html.helper';
import type { TargetPreviewProps } from '@/props/ui/previews.props';
import { isPostPublished } from './post-published.helper';

function resolveIngredientMediaKind(
  category: IngredientCategory | undefined,
): string {
  switch (category) {
    case IngredientCategory.VIDEO:
    case IngredientCategory.VIDEO_EDIT:
      return 'video';
    case IngredientCategory.GIF:
      return 'gif';
    default:
      return 'image';
  }
}

/**
 * Every attached ingredient counts as media, URL or not: the preview's
 * validation counts items, and a Library asset whose URL is not hydrated is
 * still attached (the editor shows it). The renderer draws a placeholder for
 * an item without a URL.
 */
export function buildPostMedia(post: IPost): IReleaseMediaReference[] {
  return (post.ingredients ?? []).map((ingredient, index) => ({
    assetId: ingredient.id,
    height: ingredient.metadataHeight,
    kind: resolveIngredientMediaKind(ingredient.category),
    order: index,
    url:
      ingredient.cdnUrl ??
      ingredient.ingredientUrl ??
      ingredient.thumbnailUrl ??
      null,
    width: ingredient.metadataWidth,
  }));
}

/**
 * The target settings the preview validates. YouTube's required privacy can
 * live on the post's visibility alone (the composer stores it there), so it
 * is resolved the same way the YouTube settings panel shows it. An Instagram
 * draft with no placement shows the one publishing gives it.
 */
function buildPreviewSettings(post: IPost): Record<string, unknown> {
  const settings = post.targetSettings ?? {};
  if (post.platform === Platform.INSTAGRAM) {
    const media = buildPostMedia(post);
    return withInstagramPlacement(
      settings,
      media.length === 1 && media[0]?.kind === 'video',
    );
  }
  if (post.platform !== Platform.YOUTUBE) {
    return settings;
  }
  const privacyStatus = displayedYouTubeAudience(
    post.visibility,
    settings.privacyStatus,
  );
  return privacyStatus ? { ...settings, privacyStatus } : settings;
}

/**
 * Live preview contract for the post-editor sidebar: the same post being
 * edited, rendered through the shared per-platform preview renderers.
 * Returns `null` when the post has no resolved platform — the editor has
 * nothing to preview against yet.
 *
 * Caption lives on the release `baseContent`. X does not declare a `caption`
 * setting, so stuffing the body into `settings.caption` marks the preview
 * blocked even when the tweet itself is valid.
 */
export function buildPostTargetPreview(
  post: IPost,
  descriptionDraft: string,
  credential: ICredential | undefined,
  firstComment = '',
): TargetPreviewProps | null {
  if (!post.platform) {
    return null;
  }

  const isProviderDraft =
    post.isProviderDraft ?? isProviderDraftDelivered(post);
  const body = descriptionDraft || (post.description ?? '');
  const caption = stripHtmlToPlainText(body);
  // An article keeps its formatting, which the preview renders.
  const baseContent = isXArticleTargetSettings(
    post.platform,
    post.targetSettings,
  )
    ? body
    : caption;

  return {
    credential: credential ?? {
      externalAvatar: null,
      externalHandle: undefined,
      externalName: undefined,
      label: undefined,
      platform: post.platform,
    },
    release: {
      attachments: firstComment
        ? [
            {
              body: firstComment,
              createdAt: post.createdAt,
              id: `${post.id}-first-comment`,
              isDeleted: false,
              kind: ReleaseAttachmentKind.COMMENT,
              order: 0,
              releaseId: post.groupId ?? post.id,
              updatedAt: post.updatedAt,
            },
          ]
        : [],
      baseContent,
      media: buildPostMedia(post),
      title: post.label?.trim() || caption || 'Untitled post',
    },
    target: {
      analytics: {
        collection: {
          capability: TargetAnalyticsCapability.UNSUPPORTED,
          error: null,
          freshness: TargetAnalyticsFreshness.UNAVAILABLE,
          lastCollectedAt: null,
          requestedAt: null,
          state: TargetAnalyticsCollectionState.PENDING,
        },
        snapshot: null,
        state: 'unavailable',
      },
      attachments: [],
      createdAt: post.createdAt,
      credentialId: post.credentialId ?? post.credential?.id ?? '',
      executionState: isProviderDraft
        ? TargetExecutionState.DRAFT
        : isPostPublished(post)
          ? TargetExecutionState.PUBLISHED
          : (post.targetExecutionState ?? TargetExecutionState.DRAFT),
      isProviderDraft,
      id: `${post.id}-target`,
      isDeleted: post.isDeleted,
      order: 0,
      platform: post.platform,
      releaseId: post.groupId ?? post.id,
      analyticsFailureCount: post.analyticsFailureCount,
      removedFromPlatformAt: post.removedFromPlatformAt,
      retryCount: 0,
      settings: buildPreviewSettings(post),
      source: ReleaseTargetSource.MANUAL,
      timezone: 'UTC',
      updatedAt: post.updatedAt,
      validationIssues: [],
      validationState: TargetValidationState.PENDING,
      visibility: post.visibility ?? PostVisibility.PUBLIC,
    },
  };
}
