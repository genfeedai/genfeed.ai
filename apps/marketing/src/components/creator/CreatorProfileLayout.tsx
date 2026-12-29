import { creatorProfilePath } from '@genfeedai/contracts/constants';
import type { CreatorProfileLayoutProps } from '@props/content/creator.props';
import { EnvironmentService } from '@services/core/environment.service';
import CreatorFrame from './CreatorFrame';
import CreatorHeader from './CreatorHeader';
import CreatorTabs from './CreatorTabs';

/**
 * The creator showcase. The profile itself (`active` is null) is the header
 * and its sections; the images and videos views add the tabs.
 */
export default function CreatorProfileLayout({
  active,
  brand,
  children,
  counts,
  handle,
  hasAnalytics,
  isClaimable,
  reach,
}: CreatorProfileLayoutProps): React.ReactElement {
  return (
    <CreatorFrame
      bannerAlt={`${brand.label?.trim() || `@${handle}`} banner`}
      bannerUrl={brand.bannerUrl}
    >
      <CreatorHeader
        brand={brand}
        handle={handle}
        profileUrl={`${EnvironmentService.apps.website}${creatorProfilePath(handle)}`}
        hasAnalytics={hasAnalytics}
        isClaimable={isClaimable}
        reach={reach}
      />
      {active ? (
        <CreatorTabs active={active} counts={counts} handle={handle} />
      ) : null}
      <div className="min-w-0">{children}</div>
    </CreatorFrame>
  );
}
