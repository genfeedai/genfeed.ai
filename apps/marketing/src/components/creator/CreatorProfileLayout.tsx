import { creatorProfilePath } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers';
import type { CreatorProfileLayoutProps } from '@props/content/creator.props';
import { EnvironmentService } from '@services/core/environment.service';
import { BrandBanner } from '@ui/primitives/brand-banner';
import CreatorHeader from './CreatorHeader';
import CreatorTabs from './CreatorTabs';

/**
 * The creator showcase on one centered column. The banner is the page's
 * backdrop: it runs full width behind the header and fades into the page, so
 * the creator's content is never squeezed under a thin strip. The profile
 * itself (`active` is null) is the header and one section per kind; a kind's
 * own view adds the tabs, with the kind's filter on their row.
 */
export default function CreatorProfileLayout({
  active,
  brand,
  children,
  counts,
  filter,
  handle,
  reach,
}: CreatorProfileLayoutProps): React.ReactElement {
  const hasBanner = Boolean(brand.bannerUrl);

  return (
    <div className="relative">
      {brand.bannerUrl ? (
        <div className="absolute inset-x-0 top-0 h-[420px] sm:h-[520px]">
          <BrandBanner
            alt={`${brand.label?.trim() || `@${handle}`} banner`}
            className="aspect-auto h-full"
            isPriority
            sizes="100vw"
            src={brand.bannerUrl}
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-b from-background/10 via-background/40 to-background"
          />
        </div>
      ) : null}
      <div
        className={cn(
          'relative mx-auto w-full max-w-[640px] space-y-6 px-4 pb-16',
          hasBanner ? 'pt-28 sm:pt-52' : 'pt-6',
        )}
      >
        <CreatorHeader
          brand={brand}
          handle={handle}
          profileUrl={`${EnvironmentService.apps.website}${creatorProfilePath(handle)}`}
          reach={reach}
        />
        {active ? (
          <CreatorTabs
            active={active}
            counts={counts}
            filter={filter}
            handle={handle}
          />
        ) : null}
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}
