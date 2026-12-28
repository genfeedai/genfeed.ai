'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { getPublishingPostHref } from '@helpers/content/posts.helper';
import { cn } from '@helpers/formatting/cn/cn.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { buttonVariants } from '@ui/primitives/button.variants';
import { hoverRevealClassName } from '@ui/styles/hover-reveal';
import {
  buildSourcePostVariationsHref,
  isSourcePostVariationPlatform,
} from '@utils/url/desktop-loop-url.util';
import { BotMessageSquare, ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReleaseRailActionsProps } from '@/features/posts/props/release-rail.props';
import { visibleTargets } from '@/features/posts/rail/release-rail-row.helpers';
import { isTargetLive } from '@/features/posts/shared/release-status.helpers';

export default function ReleaseRailActions({
  release,
}: ReleaseRailActionsProps) {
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
