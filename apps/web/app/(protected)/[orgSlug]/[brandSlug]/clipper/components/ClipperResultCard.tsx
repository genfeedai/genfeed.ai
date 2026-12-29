import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  ComponentSize,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { formatMinutesSeconds } from '@genfeedai/helpers/formatting/duration/duration.helper';
import { buildClipperDraftAgentHref } from '@genfeedai/utils/url/desktop-loop-url.util';
import { downloadUrl } from '@helpers/media/download/download.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Card from '@ui/card/Card';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import ExpiredVideoNotice, {
  DeletedVideoNotice,
} from '@ui/masonry/shared/ExpiredVideoNotice';
import { Badge } from '@ui/primitives/badge';
import type { BadgeVariant } from '@ui/primitives/badge.variants';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import Spinner from '@ui/primitives/spinner';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { Download, Library, Rocket, SquarePen } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type {
  ClipperLibraryLinkStatus,
  ClipperReadyAction,
  ClipperResultCardProps,
  ClipStatus,
  ViralityBadgeProps,
} from '@/props/studio/clipper.props';

const NON_ALPHANUMERIC_CHARS_PATTERN = /[^a-zA-Z0-9]/g;

const STATUS_CONFIG: Record<
  ClipStatus,
  { labelKey?: string; variant: BadgeVariant }
> = {
  captioning: {
    variant: 'info',
    labelKey: 'clipStatus.captioning',
  },
  completed: {
    variant: 'success',
    labelKey: 'clipStatus.completed',
  },
  degraded: {
    variant: 'warning',
  },
  extracting: {
    variant: 'warning',
    labelKey: 'clipStatus.extracting',
  },
  failed: {
    variant: 'destructive',
    labelKey: 'clipStatus.failed',
  },
  pending: {
    variant: 'secondary',
    labelKey: 'clipStatus.pending',
  },
  reframing: {
    variant: 'info',
    labelKey: 'clipStatus.reframing',
  },
  validating: {
    variant: 'info',
    labelKey: 'clipStatus.validating',
  },
};

function ViralityBadge({ score }: ViralityBadgeProps) {
  const translate = useTranslations('pages.studioClipper');

  let color = 'text-muted-foreground';
  if (score >= 80) color = 'text-success';
  else if (score >= 60) color = 'text-warning';
  else if (score >= 40) color = 'text-warning';

  return (
    <SimpleTooltip label={translate('viralityScore')}>
      <span className={`font-mono text-xs ${color}`}>{score}</span>
    </SimpleTooltip>
  );
}

export default function ClipperResultCard({
  clip,
  clipsService,
  mode,
  projectId,
}: ClipperResultCardProps) {
  const t = useTranslations('pages.studioClipper');
  const { push } = useRouter();
  const { href } = useOrgUrl();
  const [retryLink, setRetryLink] = useState<{
    error?: string;
    ingredientId?: string;
    status?: ClipperLibraryLinkStatus;
  } | null>(null);
  const libraryLink = {
    error: retryLink?.error ?? clip.libraryLinkError,
    ingredientId: retryLink?.ingredientId ?? clip.ingredientId,
    status: retryLink?.status ?? clip.libraryLinkStatus,
  };
  const statusConfig = STATUS_CONFIG[clip.status] || STATUS_CONFIG.pending;
  // The record keeps its link after its file expired or a member deleted it.
  const isExpired = Boolean(clip.storageExpiredAt);
  const isUnavailable = isExpired || Boolean(clip.isDeletedFromLibrary);
  const UnavailableNotice = isExpired ? ExpiredVideoNotice : DeletedVideoNotice;
  const videoUrl = isUnavailable
    ? undefined
    : clip.captionedVideoUrl || clip.videoUrl;
  const isInLibrary =
    !clip.isDeletedFromLibrary &&
    libraryLink.status === 'linked' &&
    Boolean(libraryLink.ingredientId);
  const canRetryLibraryLink =
    clip.status === 'completed' &&
    Boolean(videoUrl) &&
    libraryLink.status === 'failed';
  const canUseAction = useCallback(
    (action: ClipperReadyAction) => {
      const readyActions = clip.readiness?.readyActions;

      if (readyActions && readyActions.length > 0) {
        return readyActions.includes(action);
      }

      return clip.status === 'completed';
    },
    [clip.readiness?.readyActions, clip.status],
  );
  const canEdit = Boolean(videoUrl && canUseAction('edit'));
  const canPublish = Boolean(videoUrl && canUseAction('publish'));
  const canDownload = Boolean(videoUrl && canUseAction('download'));
  const hasReadyAction = canEdit || canPublish || canDownload;

  const handleEdit = useCallback(async () => {
    if (!videoUrl) return;

    try {
      const handoff = await clipsService.createEditorHandoff(
        projectId,
        clip.id,
      );

      push(href(handoff.editorPath));
    } catch {
      push(href(APP_ROUTES.STUDIO.EDITOR));
    }
  }, [clip.id, projectId, videoUrl, clipsService, href, push]);

  const handlePublish = useCallback(async () => {
    const handoff = await clipsService.createPublishHandoff(projectId, clip.id);
    const asset = handoff.payload.assets[0];
    const title = handoff.payload.metadata?.title ?? clip.title;
    const description =
      handoff.payload.metadata?.summary ?? asset?.caption ?? clip.summary;
    push(
      href(
        buildClipperDraftAgentHref({
          description,
          ingredientId:
            handoff.payload.metadata?.ingredientId ??
            libraryLink.ingredientId ??
            undefined,
          mediaUrl: asset?.mediaUrl ?? videoUrl ?? undefined,
          title,
        }),
      ),
    );
  }, [
    clip.id,
    clip.summary,
    clip.title,
    libraryLink.ingredientId,
    projectId,
    videoUrl,
    clipsService,
    href,
    push,
  ]);

  const handleRetryLibraryLink = useCallback(async () => {
    const result = await clipsService.retryLibraryLink(projectId, clip.id);
    setRetryLink({
      error: result.error,
      ingredientId: result.ingredientId,
      status: result.status,
    });
  }, [clip.id, clipsService, projectId]);

  const handleDownload = useCallback(async () => {
    if (!videoUrl) return;

    await downloadUrl(
      videoUrl,
      `${clip.title.replace(NON_ALPHANUMERIC_CHARS_PATTERN, '_')}.mp4`,
    );
  }, [videoUrl, clip.title]);

  return (
    <Card className="group h-full" gap={CardGap.NONE} bodyClassName="h-full">
      {/* Header */}
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          {!isUnavailable && (
            <Badge variant={statusConfig.variant}>
              {statusConfig.labelKey
                ? t(statusConfig.labelKey)
                : t('reviewRequired')}
            </Badge>
          )}
          {clip.clipType && <Badge variant="secondary">{clip.clipType}</Badge>}
          <Badge variant="secondary">
            {(clip.mode ?? mode ?? 'avatar') === 'raw-cut'
              ? t('modeRawCut')
              : t('modeAvatar')}
          </Badge>
          {isInLibrary && <Badge variant="secondary">{t('inLibrary')}</Badge>}
        </div>
        <ViralityBadge score={clip.viralityScore} />
      </div>

      {isUnavailable && (
        <UnavailableNotice
          className="static mb-3"
          ingredientId={clip.ingredientId ?? clip.id}
        />
      )}

      {clip.status === 'completed' && videoUrl && (
        <div
          className={
            'mb-3 aspect-video overflow-hidden rounded-lg bg-black' // design-system-allow-content-color -- video letterbox
          }
        >
          <VideoPlayer
            ariaLabel={t('previewClip', { title: clip.title })}
            src={videoUrl}
            className={
              'bg-black' /* design-system-allow-content-color -- video letterbox */
            }
            config={{
              autoPlay: false,
              controls: true,
              loop: false,
              muted: false,
              playsInline: true,
              preload: 'metadata',
            }}
          />
        </div>
      )}

      {/* Title & Summary */}
      <h3 className="mb-1 line-clamp-2 text-sm font-medium text-foreground">
        {clip.title}
      </h3>
      <p className="mb-3 line-clamp-2 text-xs text-muted-foreground">
        {clip.summary}
      </p>

      {/* Metadata */}
      <div className="mb-3 flex items-center gap-3 text-2xs text-muted-foreground/80">
        <span>{formatMinutesSeconds(clip.duration)}</span>
        <span>
          {formatMinutesSeconds(clip.startTime)} →{' '}
          {formatMinutesSeconds(clip.endTime)}
        </span>
      </div>

      {/* Tags */}
      {clip.tags.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-1">
          {clip.tags.slice(0, 3).map((tag) => (
            <Badge key={tag} variant="secondary" casing="normal">
              #{tag}
            </Badge>
          ))}
          {clip.tags.length > 3 && (
            <span className="text-2xs text-muted-foreground/80">
              +{clip.tags.length - 3}
            </span>
          )}
        </div>
      )}

      {/* Actions -- visible when ready */}
      {hasReadyAction && videoUrl && (
        <div className="mt-auto flex gap-2 pt-2">
          {canEdit && (
            <Button
              variant={ButtonVariant.SECONDARY}
              size={ButtonSize.XS}
              className="min-h-11 flex-1 sm:min-h-8"
              onClick={handleEdit}
              title={t('editInStudio')}
            >
              <SquarePen className="size-3.5" />
              <span>{t('edit')}</span>
            </Button>
          )}
          {canPublish && (
            <Button
              variant={ButtonVariant.DEFAULT}
              size={ButtonSize.XS}
              className="min-h-11 flex-1 sm:min-h-8"
              action="clipper.publish"
              onClick={handlePublish}
              title={t('publishToSocialPlatforms')}
            >
              <Rocket className="size-3.5" />
              <span>{t('publish')}</span>
            </Button>
          )}
          {canDownload && (
            <Button
              variant={ButtonVariant.SECONDARY}
              size={ButtonSize.ICON}
              className="min-h-11 min-w-11 sm:min-h-8 sm:min-w-8"
              onClick={handleDownload}
              aria-label={t('downloadVideo')}
              title={t('downloadVideo')}
            >
              <Download className="size-3.5" />
            </Button>
          )}
        </div>
      )}

      {/* Processing indicator */}
      {!hasReadyAction &&
        !isUnavailable &&
        clip.status !== 'failed' &&
        clip.status !== 'degraded' && (
          <div className="mt-auto flex items-center justify-center pt-3">
            <Spinner size={ComponentSize.SM} tone="muted" />
          </div>
        )}

      {canRetryLibraryLink && (
        <div className="mt-2">
          <Button
            variant={ButtonVariant.SECONDARY}
            size={ButtonSize.XS}
            className="min-h-11 w-full sm:min-h-8"
            onClick={handleRetryLibraryLink}
            title={t('retrySavingThisClipTo')}
          >
            <Library className="size-3.5" />
            <span>{t('retryLibraryLink')}</span>
          </Button>
          {libraryLink.error && (
            <InlineMessage className="mt-1" size="xs" tone="error">
              {libraryLink.error}
            </InlineMessage>
          )}
        </div>
      )}

      {/* Failed state */}
      {clip.status === 'failed' && (
        <div className="mt-auto pt-2">
          <InlineMessage role="none" size="xs" tone="error">
            {t('generationFailed')}
          </InlineMessage>
        </div>
      )}
      {clip.status === 'degraded' && (
        <div className="mt-auto pt-2">
          <InlineMessage role="none" size="xs" tone="warning">
            {t('reviewRequired')}
          </InlineMessage>
          <InlineMessage className="mt-1" role="none" size="xs" tone="muted">
            {clip.mediaValidation?.issues.join(' ') ??
              t('mediaReadinessFailed')}
          </InlineMessage>
        </div>
      )}
    </Card>
  );
}
