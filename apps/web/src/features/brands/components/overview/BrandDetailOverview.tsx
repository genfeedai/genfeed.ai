'use client';

import type { BrandDetailOverviewProps } from '@props/pages/brand-detail.props';
import { EditableText } from '@ui/primitives/editable-text';
import { useTranslations } from 'next-intl';
import BrandLogoField from './BrandLogoField';

/**
 * The brand's header in its details panel: the picture beside the name and
 * handle, then the visibility control and the description, each on a full row.
 * The panel is narrow on every screen, so there is one layout. The name and
 * description are edited in place.
 */
export default function BrandDetailOverview({
  brand,
  isGeneratingLogo,
  onUploadLogo,
  onGenerateLogo,
  onUpdateBrand,
  visibility,
}: BrandDetailOverviewProps) {
  const t = useTranslations('pages.brandDetailOverview');

  return (
    <header className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3">
      <BrandLogoField
        isGenerating={isGeneratingLogo}
        logoUrl={brand.logoUrl}
        name={brand.label}
        onGenerate={onGenerateLogo}
        onUpload={onUploadLogo}
      />

      <div className="min-w-0 self-start pt-1">
        <EditableText
          ariaLabel={t('editBrandName')}
          className="mb-1"
          displayClassName="text-2xl font-semibold"
          isRequired
          onSave={(value) => onUpdateBrand('label', value)}
          value={brand.label}
        />
        {brand.slug ? (
          <p className="text-sm text-muted-foreground">@{brand.slug}</p>
        ) : null}
      </div>

      {visibility ? <div className="col-span-full">{visibility}</div> : null}

      <div className="col-span-full max-w-prose">
        <EditableText
          ariaLabel={t('editBrandDescription')}
          displayClassName="text-base leading-7 text-foreground/80"
          isMultiline
          onSave={(value) => onUpdateBrand('description', value)}
          placeholder={t('addDescription')}
          value={brand.description}
        />
      </div>
    </header>
  );
}
