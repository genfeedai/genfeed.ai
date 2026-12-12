import { cn } from '@genfeedai/helpers';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { BrandBanner } from '@ui/primitives/brand-banner';
import type { ReactNode } from 'react';

export interface BrandProfileHeaderProps {
  /** Brand name: the picture alt text and the logo's initials. */
  label: string;
  bannerUrl?: string | null;
  logoUrl?: string | null;
  /** Responsive `sizes` hint for the banner picture. */
  bannerSizes?: string;
  /** Replaces the read-only banner, e.g. with one that carries upload actions. */
  bannerSlot?: ReactNode;
  /** Replaces the read-only logo. */
  logoSlot?: ReactNode;
  /**
   * The banner fades into the page and the logo sits centred on its lower
   * edge, in flow: no content clearance is needed. The logo overlaps less on
   * narrow screens, where the banner is short.
   */
  hasFade?: boolean;
  className?: string;
}

/**
 * The banner with the logo tile overlapping its bottom edge, centered. One
 * header for the public profile and every page that previews a brand, so the
 * banner (X header ratio, 3:1) and the logo tile never drift apart. Without a
 * banner the logo sits alone; the content below clears the overlap itself via
 * `hasBrandProfileHeaderOverlap`.
 */
export default function BrandProfileHeader({
  bannerSizes,
  bannerSlot,
  bannerUrl,
  className,
  hasFade = false,
  label,
  logoSlot,
  logoUrl,
}: BrandProfileHeaderProps) {
  const banner =
    bannerSlot ??
    (bannerUrl ? (
      <BrandBanner
        alt={`${label} banner`}
        isPriority
        shape="rounded"
        sizes={bannerSizes}
        src={bannerUrl}
      />
    ) : null);
  const logo = logoSlot ?? (
    <BrandAvatar alt={`${label} logo`} name={label} size="2xl" src={logoUrl} />
  );
  const hasBanner = Boolean(banner);

  if (hasFade && hasBanner) {
    return (
      <div
        className={cn('flex flex-col items-center', className)}
        data-testid="brand-profile-header"
      >
        <div className="relative w-full">
          {banner}
          {/* Only the lower half: actions in a banner's top corner stay clear. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 rounded-b-xl bg-gradient-to-b from-transparent to-background"
            data-testid="brand-profile-banner-fade"
          />
        </div>
        <div
          className="relative z-10 -mt-8 sm:-mt-16"
          data-testid="brand-profile-logo"
        >
          {logo}
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn('relative', className)}
      data-testid="brand-profile-header"
    >
      {banner}
      <div
        className={cn(
          'flex justify-center',
          hasBanner && 'absolute inset-x-0 -bottom-12',
        )}
      >
        {logo}
      </div>
    </div>
  );
}

/** Space the content under the header needs so the logo's overlap clears it. */
export function hasBrandProfileHeaderOverlap(
  bannerUrl?: string | null,
): boolean {
  return Boolean(bannerUrl);
}
