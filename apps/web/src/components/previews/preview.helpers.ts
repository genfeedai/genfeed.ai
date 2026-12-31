import {
  ReleaseAttachmentKind,
  TargetExecutionState,
  TargetValidationState,
} from '@genfeedai/contracts';
import {
  type ChannelTargetValidationResult,
  isXArticleTargetSettings,
} from '@genfeedai/contracts/api-types/contracts';
import type {
  IChannelTarget,
  IReleaseAttachment,
  IReleaseMediaReference,
} from '@genfeedai/contracts/interfaces';
import { articleBodyToHtml } from '@genfeedai/helpers/content/article-body.helper';
import { stripHtmlToPlainText } from '@genfeedai/helpers/security/strip-html.helper';
import type {
  PlatformPreviewLinkCard,
  PlatformPreviewTarget,
} from '@genfeedai/props/components/platform-preview.props';
import {
  extractFirstUrl,
  formatHandle,
} from '@ui/posts/platform-preview/platform-preview.helpers';
import type {
  TargetPreviewCredential,
  TargetPreviewProps,
  TargetPreviewRelease,
} from '@/props/ui/previews.props';

const LEADING_AT_PATTERN = /^@/;

/**
 * A target's `settings.caption` is the per-platform text override; falling
 * back to the release's shared `baseContent` when no override is set.
 */
function resolveTargetBody(
  release: TargetPreviewRelease,
  target: IChannelTarget,
): string {
  const override = target.settings?.caption;
  return typeof override === 'string' && override.trim().length > 0
    ? override
    : (release.baseContent ?? '');
}

/** The formatted body of a native X Article; undefined for any other target. */
function resolveTargetArticleHtml(
  release: TargetPreviewRelease,
  target: IChannelTarget,
): string | undefined {
  return isXArticleTargetSettings(target.platform, target.settings)
    ? articleBodyToHtml(resolveTargetBody(release, target)) || undefined
    : undefined;
}

export function resolveTargetCaption(
  release: TargetPreviewRelease,
  target: IChannelTarget,
): string {
  // Release content comes from stored post HTML; captions are plain text.
  return stripHtmlToPlainText(
    resolveTargetArticleHtml(release, target) ??
      resolveTargetBody(release, target),
  );
}

function attachmentAppliesToTarget(
  attachment: IReleaseAttachment,
  target: IChannelTarget,
): boolean {
  if (attachment.targetId && attachment.targetId !== target.id) {
    return false;
  }

  return !attachment.platform || attachment.platform === target.platform;
}

function sortByOrder(attachments: IReleaseAttachment[]): IReleaseAttachment[] {
  return [...attachments].sort((a, b) => a.order - b.order);
}

/**
 * Attachments can live at either level: `release.attachments` carries
 * release-wide entries (e.g. a global signature shared by every target),
 * while `target.attachments` carries entries scoped to one channel target.
 * Both are candidates for a given target's rendered preview.
 */
function collectApplicableAttachments(
  release: TargetPreviewRelease,
  target: IChannelTarget,
  kind: ReleaseAttachmentKind,
): IReleaseAttachment[] {
  const candidates = [
    ...(release.attachments ?? []),
    ...(target.attachments ?? []),
  ];

  return sortByOrder(
    candidates.filter(
      (attachment) =>
        attachment.kind === kind &&
        attachmentAppliesToTarget(attachment, target),
    ),
  );
}

/**
 * Signature attachments append to the caption exactly once: every matching
 * `SIGNATURE` attachment (release-wide or target-scoped) is joined, in
 * order, into a single trailing block.
 */
export function resolveSignature(
  release: TargetPreviewRelease,
  target: IChannelTarget,
): string | undefined {
  const signatures = collectApplicableAttachments(
    release,
    target,
    ReleaseAttachmentKind.SIGNATURE,
  );

  if (signatures.length === 0) {
    return undefined;
  }

  return signatures.map((signature) => signature.body).join('\n');
}

/**
 * The first comment shown under a published post. Only the lowest-order
 * `COMMENT` attachment is placed there — later ones are follow-up replies,
 * not part of this preview's scope.
 */
export function resolveFirstComment(
  release: TargetPreviewRelease,
  target: IChannelTarget,
): string | undefined {
  const comments = collectApplicableAttachments(
    release,
    target,
    ReleaseAttachmentKind.COMMENT,
  );

  return comments[0]?.body;
}

export function getAuthorName(
  credential: TargetPreviewCredential,
): string | undefined {
  return (
    credential.externalName?.trim() ||
    credential.label?.trim() ||
    credential.externalHandle?.trim().replace(LEADING_AT_PATTERN, '') ||
    undefined
  );
}

/** Some accounts have no handle (a Facebook Page): show none, never a fake. */
export function getAuthorHandle(
  credential: TargetPreviewCredential,
): string | undefined {
  return formatHandle(credential.externalHandle ?? undefined);
}

function toPreviewMedia(
  media: IReleaseMediaReference[] | undefined,
): PlatformPreviewTarget['media'] {
  return [...(media ?? [])]
    .sort((left, right) => (left.order ?? 0) - (right.order ?? 0))
    .map((item) => ({
      height: item.height ?? undefined,
      id: item.assetId,
      isAnimated: item.kind === 'gif',
      kind:
        item.kind === 'video' || item.kind === 'short_video'
          ? item.kind
          : 'image',
      url: item.url || undefined,
      width: item.width ?? undefined,
    }));
}

function resolveLinkPreview(
  text: string,
  linkPreviews: TargetPreviewProps['linkPreviews'],
): PlatformPreviewLinkCard | undefined {
  const url = extractFirstUrl(text);
  return url ? linkPreviews?.[url] : undefined;
}

/**
 * The problem a booked post stores from its booking check. A stored "valid" is
 * left out: posts booked before TikTok's levels were checked store it too. So
 * is a draft's, which an edit does not renew.
 */
function resolveBookingValidation(
  target: IChannelTarget,
): ChannelTargetValidationResult | undefined {
  const isInvalid = target.validationState === TargetValidationState.INVALID;
  if (
    target.executionState !== TargetExecutionState.SCHEDULED ||
    (!isInvalid && target.validationState !== TargetValidationState.WARNING)
  ) {
    return undefined;
  }
  const issues = target.validationIssues.map((message, index) => ({
    code: 'channel_target.booking_check',
    field: `validationIssues.${index}`,
    message,
    severity: isInvalid ? ('error' as const) : ('warning' as const),
  }));
  return {
    errors: isInvalid ? issues : [],
    platform: target.platform,
    valid: !isInvalid,
    validationState: target.validationState,
    warnings: isInvalid ? [] : issues,
  };
}

export function buildTargetPreview({
  release,
  target,
  credential,
  linkPreviews,
  replies = [],
  tiktokPrivacyOptions,
}: TargetPreviewProps): PlatformPreviewTarget {
  const caption = resolveTargetCaption(release, target);
  const signature = resolveSignature(release, target);
  const { caption: _captionOverride, ...channelSettings } =
    target.settings ?? {};
  const text = signature ? `${caption}\n\n${signature}` : caption;
  const media = toPreviewMedia(release.media);
  return {
    articleHtml: resolveTargetArticleHtml(release, target),
    bookingValidation: resolveBookingValidation(target),
    author: {
      avatarUrl: credential.externalAvatar || undefined,
      handle: getAuthorHandle(credential),
      name: getAuthorName(credential),
    },
    caption: text,
    firstComment: resolveFirstComment(release, target),
    id: target.id,
    linkPreview: resolveLinkPreview(text, linkPreviews),
    media,
    platform: target.platform,
    settings: channelSettings,
    threadSegments:
      replies.length > 0
        ? [
            { caption: text, id: target.id, media },
            ...replies.map((reply) => ({
              caption: reply.caption,
              id: reply.id,
              linkPreview: resolveLinkPreview(reply.caption, linkPreviews),
              media: toPreviewMedia(reply.media),
            })),
          ]
        : undefined,
    tiktokPrivacyOptions,
    title: release.title,
  };
}
