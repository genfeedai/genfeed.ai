import { GENFEED_BRAND_HANDLE } from '@genfeedai/contracts/constants';
import type { CreatorHeaderProps } from '@props/content/creator.props';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import ProfileSubscribe from '@web-components/profile/ProfileSubscribe';
import CopyLinkButton from './CopyLinkButton';
import CreatorAccounts from './CreatorAccounts';
import CreatorReach from './CreatorReach';
import SupportCreatorButton from './SupportCreatorButton';
import ViewTracker from './ViewTracker';

const ACTION_CLASS =
  'h-14 w-full justify-center rounded-full text-base font-semibold';

/**
 * Who the creator is and how to follow them, on one centered column: the
 * picture, the name, the bio and what the posts reached, then the actions as
 * full-width buttons, Subscribe first, then Support and one button per
 * connected account. Copy link sits in the top corner over the banner.
 */
export default function CreatorHeader({
  brand,
  handle,
  profileUrl,
  reach = null,
}: CreatorHeaderProps): React.ReactElement {
  const label = brand.label?.trim() || `@${handle}`;

  return (
    <header className="relative flex flex-col items-center gap-3 text-center">
      <div className="absolute -top-2 right-0">
        <CopyLinkButton className="rounded-full" url={profileUrl} />
      </div>

      <BrandAvatar
        alt={`${label} logo`}
        name={label}
        size="3xl"
        src={brand.logoUrl}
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
        {handle === GENFEED_BRAND_HANDLE ? null : (
          <SupportCreatorButton
            className={ACTION_CLASS}
            handle={handle}
            label="Support"
            logoUrl={brand.logoUrl}
          />
        )}
        <CreatorAccounts brand={brand} handle={handle} />
      </div>
      <ViewTracker id={brand.id} target="profile" />
    </header>
  );
}
