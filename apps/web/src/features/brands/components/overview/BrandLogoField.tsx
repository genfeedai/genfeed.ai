'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { Button } from '@ui/primitives/button';
import { hoverRevealClassName } from '@ui/styles/hover-reveal';
import { ImagePlus, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';

const ICON_BUTTON_CLASS = 'shrink-0 [&_svg]:size-3.5';

export interface BrandLogoFieldProps {
  isGenerating?: boolean;
  logoUrl?: string | null;
  name: string;
  onGenerate: () => void;
  onUpload: () => void;
}

/**
 * The brand's logo tile with its two actions on the picture, the way the
 * banner carries its own: upload and generate appear on hover. A brand with
 * no logo shows the initials tile with the actions at rest, because they are
 * what fills it.
 */
export default function BrandLogoField({
  isGenerating = false,
  logoUrl,
  name,
  onGenerate,
  onUpload,
}: BrandLogoFieldProps) {
  const t = useTranslations('pages.brandDetailOverview');
  const hasLogo = Boolean(logoUrl);

  return (
    <BrandAvatar
      alt={t('logoAlt', { name })}
      name={name}
      size="3xl"
      src={logoUrl}
    >
      <div
        className={cn(
          'absolute inset-0 flex justify-center transition-opacity',
          hasLogo
            ? cn(
                'items-center bg-black/50' /* design-system-allow-content-color -- scrim over the brand logo */,
                // The spinner stays on screen while it generates.
                !isGenerating && hoverRevealClassName(),
              )
            : 'items-end pb-2',
        )}
      >
        <div className="flex gap-1.5">
          <Button
            ariaLabel={t('uploadProfilePicture')}
            className={ICON_BUTTON_CLASS}
            icon={<Upload className="size-3.5" />}
            isDisabled={isGenerating}
            onClick={onUpload}
            size={ButtonSize.ICON}
            variant={ButtonVariant.DEFAULT}
          />
          <Button
            ariaLabel={t('generateProfilePicture')}
            className={ICON_BUTTON_CLASS}
            icon={<ImagePlus className="size-3.5" />}
            isLoading={isGenerating}
            onClick={onGenerate}
            size={ButtonSize.ICON}
            variant={ButtonVariant.SECONDARY}
          />
        </div>
      </div>
    </BrandAvatar>
  );
}
