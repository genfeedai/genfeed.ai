'use client';

import type { BrandDetailBannerProps } from '@props/pages/brand-detail.props';
import BrandDetailBanner from '@/features/brands/components/banner/BrandDetailBanner';
import BrandLogoField, {
  type BrandLogoFieldProps,
} from '@/features/brands/components/overview/BrandLogoField';

export interface BrandProfileHeaderProps
  extends Pick<
    BrandDetailBannerProps,
    'brand' | 'isGeneratingBanner' | 'onGenerateBanner' | 'onUploadBanner'
  > {
  isGeneratingLogo?: BrandLogoFieldProps['isGenerating'];
  onGenerateLogo: BrandLogoFieldProps['onGenerate'];
  onUploadLogo: BrandLogoFieldProps['onUpload'];
}

/**
 * The top of the brand profile as the public profile shows it: the banner
 * fades into the page and the logo sits centered on its lower edge. It is one
 * picture block, so the logo and the banner read as the two images of one
 * brand instead of two separate settings rows. Each keeps its own upload and
 * generate actions on the picture. The fade covers only the lower half, so the
 * banner's actions in its top corner stay clear, and the logo overlaps less on
 * a narrow screen, where the banner is short.
 */
export default function BrandProfileHeader({
  brand,
  isGeneratingBanner,
  isGeneratingLogo = false,
  onGenerateBanner,
  onGenerateLogo,
  onUploadBanner,
  onUploadLogo,
}: BrandProfileHeaderProps) {
  return (
    <div
      className="flex flex-col items-center"
      data-testid="brand-profile-header"
    >
      <div className="relative w-full">
        <BrandDetailBanner
          brand={brand}
          isGeneratingBanner={isGeneratingBanner}
          onGenerateBanner={onGenerateBanner}
          onUploadBanner={onUploadBanner}
        />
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
        <BrandLogoField
          isGenerating={isGeneratingLogo}
          logoUrl={brand.logoUrl}
          name={brand.label}
          onGenerate={onGenerateLogo}
          onUpload={onUploadLogo}
        />
      </div>
    </div>
  );
}
