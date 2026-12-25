'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  getPostsPlatformLabel,
  getPublishingPostHref,
} from '@helpers/content/posts.helper';
import { cn } from '@helpers/formatting/cn/cn.util';
import { formatDateInTimezone } from '@helpers/formatting/timezone/timezone.helper';
import { getPlatformIconComponent } from '@helpers/ui/platform-icon/platform-icon.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { Badge } from '@ui/primitives/badge';
import { buttonVariants } from '@ui/primitives/button.variants';
import { InlineMessage } from '@ui/primitives/inline-message';
import { hoverRevealClassName } from '@ui/styles/hover-reveal';
import {
  buildSourcePostVariationsHref,
  isSourcePostVariationPlatform,
} from '@utils/url/desktop-loop-url.util';
import { BotMessageSquare, ExternalLink } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReleaseRailRowProps } from '@/features/posts/props/release-rail.props';
import {
  releaseContentPreview,
  releaseDisplayTitle,
  releaseNextInstant,
  releaseOutcomeSummary,
  targetTone,
  visibleTargets,
} from '@/features/posts/rail/release-rail-row.helpers';
import { isTargetLive } from '@/features/posts/shared/release-status.helpers';

const DEFAULT_TAG_COLOR = '#64748b';

export default function ReleaseRailRow({
  browserTimezone,
  index,
  isActive,
  onActivate,
  release,
  registerRow,
}: ReleaseRailRowProps) {
  const translate = useTranslations('pages.posts.list.rail');
  const { visible, overflow } = visibleTargets(release.targets);
  const outcome = releaseOutcomeSummary(release);
  const nextInstant = releaseNextInstant(release);
  const thumbnail = release.media?.[0]?.url;
  const tagColor = release.firstTagColor?.trim() || DEFAULT_TAG_COLOR;

  return (
    <div
      aria-selected={isActive}
      className={cn(
        'group flex items-stretch gap-3 border-b border-border bg-card px-2 py-2 transition-colors hover:bg-accent focus:outline-none focus-visible:bg-accent',
        isActive && 'bg-accent',
      )}
      data-rail-index={index}
      data-release-id={release.id}
      onClick={onActivate}
      onFocus={onActivate}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          onActivate();
        }
      }}
      ref={registerRow}
      role="option"
      tabIndex={0}
    >
      <span
        aria-hidden="true"
        className="w-1 shrink-0 rounded-full"
        style={{ backgroundColor: tagColor }}
      />

      <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-2xs text-muted-foreground">
        {thumbnail ? (
          <Image
            unoptimized
            width={40}
            height={40}
            alt=""
            className="size-full object-cover"
            src={thumbnail}
          />
        ) : (
          translate('noMedia')
        )}
      </div>

      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-foreground">
          {releaseDisplayTitle(release) || translate('open')}
        </p>
        <p className="truncate text-xs text-foreground/60">
          {releaseContentPreview(release)}
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {visible.map((target) => {
          const PlatformIcon =
            getPlatformIconComponent(target.platform) ?? ExternalLink;
          return (
            <Badge key={target.id} variant={targetTone(target)}>
              <span className="flex items-center gap-1">
                <PlatformIcon className="size-3" />
                {getPostsPlatformLabel(target.platform)}
              </span>
            </Badge>
          );
        })}
        {overflow > 0 ? (
          <Badge variant="outline">
            {translate('overflow', { count: overflow })}
          </Badge>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-2 text-xs text-foreground/60">
        {outcome.published > 0 ? (
          <span>
            {translate('outcome.published', { count: outcome.published })}
          </span>
        ) : null}
        {outcome.failed > 0 ? (
          <InlineMessage as="span" role="none" size="xs" tone="error">
            {translate('outcome.failed', { count: outcome.failed })}
          </InlineMessage>
        ) : null}
        {outcome.pending > 0 ? (
          <span>
            {translate('outcome.pending', { count: outcome.pending })}
          </span>
        ) : null}
      </div>

      <div className="w-28 shrink-0 text-right text-xs text-muted-foreground">
        {nextInstant
          ? translate('nextAt', {
              time: formatDateInTimezone(nextInstant, browserTimezone, 'short'),
            })
          : null}
      </div>

      <ReleaseRailActions release={release} />
    </div>
  );
}

export function ReleaseRailActions({
  release,
}: Pick<ReleaseRailRowProps, 'release'>) {
  const translate = useTranslations('pages.posts.list.rail');
  const { href } = useOrgUrl();
  const { visible } = visibleTargets(release.targets);
  const primaryTargetId = visible[0]?.id ?? release.id;
  return (
    <div
      className={cn(
        'flex shrink-0 items-center gap-1',
        hoverRevealClassName({ at: 'lg' }),
      )}
    >
      <Link
        aria-label={translate('open')}
        className={buttonVariants({
          size: ButtonSize.ICON,
          variant: ButtonVariant.GHOST,
        })}
        href={href(getPublishingPostHref(primaryTargetId))}
        onClick={(event) => event.stopPropagation()}
      >
        <ExternalLink className="size-4" />
      </Link>
      {visible
        .filter(
          (target) =>
            isSourcePostVariationPlatform(target.platform) &&
            isTargetLive(target),
        )
        .map((target) => (
          <Link
            aria-label={translate('openVariations')}
            className={buttonVariants({
              size: ButtonSize.ICON,
              variant: ButtonVariant.GHOST,
            })}
            href={href(
              buildSourcePostVariationsHref({
                platform: target.platform,
                postId: target.id,
              }),
            )}
            key={target.id}
            onClick={(event) => event.stopPropagation()}
          >
            <BotMessageSquare className="size-4" />
          </Link>
        ))}
    </div>
  );
}
