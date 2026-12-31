'use client';

import { CredentialPlatform } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { PlatformPreviewRendererProps } from '@genfeedai/props/components/platform-preview.props';
import { PreviewPresentation } from '@ui/posts/platform-preview/PlatformPreview.context';
import CaptionText, {
  CharacterCounter,
  LinkPreviewCard,
  ValidationIssues,
} from '@ui/posts/platform-preview/PlatformPreviewCaption';
import MediaGrid, {
  MediaCarousel,
  MediaTile,
} from '@ui/posts/platform-preview/PlatformPreviewMedia';
import PreviewShell, {
  AuthorRow,
  PreviewAccountHeader,
  PreviewReplies,
} from '@ui/posts/platform-preview/PlatformPreviewShell';
import { getPreviewStatus } from '@ui/posts/platform-preview/platform-preview.helpers';
import { Badge } from '@ui/primitives/badge';
import { useTranslations } from 'next-intl';
import { useContext } from 'react';

export default function GenericPlatformPreviewRenderer({
  target,
}: PlatformPreviewRendererProps) {
  const translate = useTranslations('ui.platformPreview');
  return (
    <PreviewShell target={target}>
      <div className="flex items-center justify-end empty:hidden">
        <CharacterCounter state={target.captionState} />
      </div>
      <div className="mt-2">
        <CaptionText target={target} />
      </div>
      <MediaGrid target={target} />
      <LinkPreviewCard target={target} />
      {target.capability ? (
        <div className="mt-3 grid gap-1 text-xs text-muted-foreground">
          <p>
            {translate('mediaKinds', {
              kinds: target.capability.media.kinds.join(', '),
            })}
            {target.capability.media.maxItems
              ? translate('mediaLimit', {
                  count: target.capability.media.maxItems,
                })
              : ''}
          </p>
          <p>
            {translate('capabilityStatus', {
              status: target.capability.status,
            })}
          </p>
        </div>
      ) : null}
      <ValidationIssues target={target} />
    </PreviewShell>
  );
}

export function CompactPreviewRenderer({
  target,
}: PlatformPreviewRendererProps) {
  const translate = useTranslations('ui.platformPreview');
  const { showValidation } = useContext(PreviewPresentation);
  const status = getPreviewStatus(target);
  const isVertical =
    target.platform === CredentialPlatform.TIKTOK ||
    target.platform === CredentialPlatform.INSTAGRAM;
  return (
    <article className="space-y-3" aria-label={target.platformLabel}>
      <div className="flex items-center justify-between gap-3">
        <AuthorRow target={target} />
        {showValidation !== false && status ? (
          <Badge variant="outline" className={cn('shrink-0', status.className)}>
            {translate(status.messageKey)}
          </Badge>
        ) : null}
      </div>
      {target.media[0] ? (
        <MediaTile
          key={target.media[0].id}
          item={target.media[0]}
          index={0}
          className={
            isVertical
              ? 'mx-auto aspect-[9/16] h-52 min-h-0'
              : 'aspect-video min-h-0 w-full'
          }
        />
      ) : null}
      {target.title?.trim() ? (
        <p className="line-clamp-2 text-sm font-medium">{target.title}</p>
      ) : null}
      <div className="line-clamp-3">
        <CaptionText target={target} />
      </div>
    </article>
  );
}

/** A slide's own shape, 4:5, as wide as its full height allows. */
const SLIDE_ASPECT = 4 / 5;

/** The post's pictures or video alone, whole. */
export function MediaPreviewRenderer({ target }: PlatformPreviewRendererProps) {
  const { mediaMaxHeight } = useContext(PreviewPresentation);
  const [first] = target.media;
  if (!first) return null;
  return target.media.length === 1 ? (
    <MediaTile fallbackAspect={1} index={0} intrinsic item={first} />
  ) : (
    <div
      style={
        mediaMaxHeight
          ? {
              maxWidth: '100%',
              width: `calc(${mediaMaxHeight} * ${SLIDE_ASPECT})`,
            }
          : undefined
      }
    >
      <MediaCarousel items={target.media} />
    </div>
  );
}

/** Networks that show a title apart from the text. */
const TITLED_PLATFORMS: ReadonlySet<string> = new Set([
  CredentialPlatform.PINTEREST,
  CredentialPlatform.REDDIT,
  CredentialPlatform.YOUTUBE,
]);

/** Everything but the post's own media, on the page itself without a card. */
export function TextPreviewRenderer({ target }: PlatformPreviewRendererProps) {
  const translate = useTranslations('ui.platformPreview');
  return (
    <article
      aria-label={translate('platformLabel', {
        platform: target.platformLabel,
      })}
    >
      <PreviewAccountHeader target={target} />
      {TITLED_PLATFORMS.has(target.platform) && target.title?.trim() ? (
        <h3 className="mt-4 text-base font-semibold text-foreground">
          {target.title}
        </h3>
      ) : null}
      <div className="mt-4">
        <CaptionText
          className="text-base leading-7 text-foreground"
          target={target}
        />
      </div>
      <div className="mt-1 flex justify-end empty:hidden">
        <CharacterCounter state={target.captionState} />
      </div>
      <LinkPreviewCard target={target} />
      <ValidationIssues target={target} />
      <PreviewReplies target={target} />
    </article>
  );
}
