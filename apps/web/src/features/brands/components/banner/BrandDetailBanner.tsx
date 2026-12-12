'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import type { BrandDetailBannerProps } from '@props/pages/brand-detail.props';
import { BrandBanner } from '@ui/primitives/brand-banner';
import { Button } from '@ui/primitives/button';
import { hoverRevealClassName } from '@ui/styles/hover-reveal';
import { Sparkles, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

const ICON_BUTTON_CLASS = 'shrink-0 [&_svg]:size-3.5';
// The settings column is at most 768px wide, so a larger picture is wasted.
const BANNER_SIZES = '(max-width: 768px) 100vw, 768px';

export default function BrandDetailBanner({
  brand,
  isGeneratingBanner,
  onUploadBanner,
  onGenerateBanner,
}: BrandDetailBannerProps) {
  const t = useTranslations('pages.brandDetailOverview');
  // A banner that fails to load falls back to the empty tile, with its two
  // actions at rest, so the owner can replace it. A new url gets a new try.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const bannerUrl = brand.bannerUrl === failedUrl ? null : brand.bannerUrl;
  const hasBanner = Boolean(bannerUrl);

  return (
    <BrandBanner
      alt={t('bannerAlt', { name: brand.label })}
      className={cn(!hasBanner && 'bg-linear-to-br from-tertiary to-muted')}
      isPriority
      onImageError={() => setFailedUrl(brand.bannerUrl ?? null)}
      shape="rounded"
      sizes={BANNER_SIZES}
      src={bannerUrl}
    >
      <div
        className={cn(
          'absolute inset-0 transition-opacity',
          // The dim layer and hover reveal are for a picture. An empty banner
          // shows its two actions at rest: they are what fills it.
          hasBanner &&
            'bg-black/50' /* design-system-allow-content-color -- scrim over the brand banner image */,
          // While it generates, the spinner stays on screen instead of waiting
          // for a hover.
          hasBanner && !isGeneratingBanner && hoverRevealClassName(),
        )}
      >
        <div className="absolute top-2 right-2 flex gap-1.5">
          <Button
            icon={<Upload className="size-3.5" />}
            ariaLabel={t('uploadBanner')}
            variant={ButtonVariant.DEFAULT}
            size={ButtonSize.ICON}
            className={ICON_BUTTON_CLASS}
            isDisabled={isGeneratingBanner}
            onClick={onUploadBanner}
          />
          <Button
            icon={<Sparkles className="size-3.5" />}
            ariaLabel={t('generateBanner')}
            variant={ButtonVariant.SECONDARY}
            size={ButtonSize.ICON}
            className={ICON_BUTTON_CLASS}
            onClick={onGenerateBanner}
            isLoading={isGeneratingBanner}
          />
        </div>
      </div>
    </BrandBanner>
  );
}
