import { brandAvatarSrc } from '@data/brand-avatar';
import { ButtonVariant } from '@genfeedai/contracts';
import {
  creatorAnalyticsPath,
  GENFEED_BRAND_HANDLE,
} from '@genfeedai/contracts/constants';
import type { CreatorHeaderProps } from '@props/content/creator.props';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { buttonVariants } from '@ui/primitives/button.variants';
import ProfileSubscribe from '@web-components/profile/ProfileSubscribe';
import { BarChart3 } from 'lucide-react';
import Link from 'next/link';
import ClaimProfileButton from './ClaimProfileButton';
import CreatorAccounts from './CreatorAccounts';
import CreatorReach from './CreatorReach';
import ShareProfileButton from './ShareProfileButton';
import SupportCreatorButton from './SupportCreatorButton';
import ViewTracker from './ViewTracker';

const ACTION_CLASS =
  'h-14 w-full justify-center rounded-full text-base font-semibold';

/**
 * Who the creator is and how to follow them, on one centered column: the
 * picture, the name, the bio and what the posts reached, then the actions:
 * Subscribe first, then Support and Analytics side by side, then the
 * connected accounts as logo buttons, up to three to a row, and "Claim this
 * profile" while the profile waits for the person it was prepared for. Share
 * profile sits in the top corner over the banner.
 */
export default function CreatorHeader({
  brand,
  handle,
  hasAnalytics = false,
  isClaimable = false,
  profileUrl,
  reach = null,
}: CreatorHeaderProps): React.ReactElement {
  const label = brand.label?.trim() || `@${handle}`;
  const isSupportShown = handle !== GENFEED_BRAND_HANDLE;

  return (
    <header className="relative flex flex-col items-center gap-3 text-center">
      <div className="absolute -top-2 right-0">
        <ShareProfileButton handle={handle} profileUrl={profileUrl} />
      </div>

      <BrandAvatar
        alt={`${label} logo`}
        name={label}
        size="3xl"
        src={brandAvatarSrc(brand)}
      />

      <div className="min-w-0">
        <h1 className="break-words text-2xl font-semibold leading-tight text-foreground">
          {label}
        </h1>
        <p className="text-sm text-foreground/60">@{handle}</p>
      </div>

      {brand.description ? (
        <p className="max-w-md text-balance text-sm leading-relaxed text-foreground/80">
          {brand.description}
        </p>
      ) : null}

      <CreatorReach reach={reach} />

      {/* Subscribe is the one primary action; the rest are secondary. */}
      <div className="flex w-full flex-col gap-3 pt-2 text-left">
        <ProfileSubscribe
          className={ACTION_CLASS}
          handle={handle}
          layout="compact"
          source="profile"
        />
        {isSupportShown || hasAnalytics ? (
          <div
            className={`grid gap-3 ${isSupportShown && hasAnalytics ? 'grid-cols-2' : 'grid-cols-1'}`}
          >
            {isSupportShown ? (
              <SupportCreatorButton
                className={ACTION_CLASS}
                handle={handle}
                label="Support"
                logoUrl={brandAvatarSrc(brand)}
              />
            ) : null}
            {hasAnalytics ? (
              <Link
                className={buttonVariants({
                  className: `${ACTION_CLASS} gap-2`,
                  variant: ButtonVariant.SECONDARY,
                })}
                href={creatorAnalyticsPath(handle)}
              >
                <BarChart3 aria-hidden="true" className="size-4" />
                Analytics
              </Link>
            ) : null}
          </div>
        ) : null}
        <CreatorAccounts brand={brand} handle={handle} />
        {isClaimable ? (
          <ClaimProfileButton brandId={brand.id} className={ACTION_CLASS} />
        ) : null}
      </div>
      <ViewTracker id={brand.id} target="profile" />
    </header>
  );
}
