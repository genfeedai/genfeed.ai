'use client';

import { AssetCategory, AssetScope, ButtonVariant } from '@genfeedai/contracts';
import {
  CLOUD_QUALITY_IMAGE_MODEL_KEY,
  creatorProfilePath,
} from '@genfeedai/contracts/constants';
import { isPublicAssetScope } from '@genfeedai/helpers';
import { useElements } from '@hooks/data/elements/use-elements/use-elements';
import { EnvironmentService } from '@services/core/environment.service';
import BrandProfileHeader from '@ui/components/brand/BrandProfileHeader';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import Container from '@ui/layout/container/Container';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { ColorInput } from '@ui/primitives/color-input';
import { Input } from '@ui/primitives/input';
import { Skeleton } from '@ui/primitives/skeleton';
import { Switch } from '@ui/primitives/switch';
import { Textarea } from '@ui/primitives/textarea';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { IdCard } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LazyModalBrandGenerate } from '@/components/lazy/modal/LazyModal';
import BrandDetailBanner from '@/features/brands/components/banner/BrandDetailBanner';
import BrandLogoField from '@/features/brands/components/overview/BrandLogoField';
import BrandProfileVisibility from '@/features/brands/components/visibility/BrandProfileVisibility';
import { useBrandDetail } from '@/hooks/pages/use-brand-detail/use-brand-detail';

const DEFAULT_PRIMARY_COLOR = '#000000';

/**
 * The brand profile as a plain settings page: the banner with the logo on it, name, handle,
 * description, primary color, then the public profile and public analytics
 * switches. Each text field saves when you leave it. The connected accounts
 * and the website links are their own pages (Socials and Links), and the
 * published articles live in Publishing.
 */
export default function BrandDetail() {
  const t = useTranslations('pages.brandDetailOverview');
  const {
    brand,
    hasBrandId,
    isLoading,
    brandId,
    isGeneratingBanner,
    isGeneratingLogo,
    isUpdating,
    handleGenerateBanner,
    handleGenerateConfirm,
    handleGenerateLogo,
    handleUpdateAccount,
    handleUpdateHandle,
    handleOpenUploadModal,
    handleCopy,
    handleRefreshBrand,
    generateModalType,
  } = useBrandDetail();
  const { imageModels } = useElements();

  const [draft, setDraft] = useState<Record<string, string>>({});
  const draftOr = (field: string, saved: string | undefined) =>
    draft[field] ?? saved ?? '';

  const generateCost = useMemo(() => {
    if (!brand || !generateModalType) {
      return 5;
    }
    const modelToUse =
      brand.defaultImageModel ||
      imageModels.find((image) => image.isDefault)?.key ||
      CLOUD_QUALITY_IMAGE_MODEL_KEY;
    const model = imageModels.find((m) => m.key === modelToUse);
    return model?.cost ?? 5;
  }, [brand, generateModalType, imageModels]);

  if (!hasBrandId) {
    return (
      <Container icon={IdCard} label={t('profileTitle')}>
        <Alert variant="destructive">Error! Invalid brand ID.</Alert>
      </Container>
    );
  }

  if (isLoading) {
    return (
      <Container icon={IdCard} label={t('profileTitle')}>
        <div
          className="flex max-w-3xl flex-col gap-10"
          data-testid="brand-detail-loading"
        >
          <div className="flex flex-col items-center">
            <Skeleton className="aspect-[3/1] w-full rounded-xl" />
            <Skeleton className="relative z-10 -mt-8 size-32 rounded-xl sm:-mt-16" />
          </div>
          <SkeletonCard showImage={false} />
        </div>
      </Container>
    );
  }

  if (!brand) {
    return (
      <Container icon={IdCard} label={t('profileTitle')}>
        <div className="flex max-w-3xl flex-col items-start gap-3">
          <Alert variant="destructive">{t('loadFailed')}</Alert>
          <Button
            onClick={() => void handleRefreshBrand()}
            variant={ButtonVariant.SECONDARY}
          >
            {t('loadRetry')}
          </Button>
        </div>
      </Container>
    );
  }

  const profileUrl = brand.slug
    ? `${EnvironmentService.apps.website}${creatorProfilePath(brand.slug)}`
    : '';

  // Fire-and-forget: the hook already reverts and toasts on failure.
  const save = (field: string, value: boolean | string) => {
    void handleUpdateAccount(field, value).catch(() => undefined);
  };

  // Once a text save settles, show the saved brand again (it is reverted when
  // the save failed) unless the user has typed something newer meanwhile.
  const releaseDraft = (field: string, submitted: string) => {
    setDraft((current) => {
      if (current[field] !== submitted) {
        return current;
      }
      const { [field]: _released, ...rest } = current;
      return rest;
    });
  };

  const saveText = (field: string, saved: string | undefined) => {
    const value = draftOr(field, saved).trim();
    // A brand always has a name: an emptied Name goes back to the saved one.
    if (field === 'label' && value === '') {
      releaseDraft(field, draft[field] ?? '');
      return;
    }
    if (value !== (saved ?? '')) {
      void handleUpdateAccount(field, value)
        .catch(() => undefined)
        .finally(() => releaseDraft(field, draft[field] ?? value));
    }
  };

  const isPublicProfile = isPublicAssetScope(brand.scope);

  return (
    <Container icon={IdCard} label={t('profileTitle')}>
      <div
        className="flex max-w-3xl flex-col gap-10"
        data-testid="brand-profile-settings"
      >
        <BrandProfileHeader
          bannerSlot={
            <BrandDetailBanner
              brand={brand}
              isGeneratingBanner={isGeneratingBanner}
              onGenerateBanner={handleGenerateBanner}
              onUploadBanner={() => handleOpenUploadModal(AssetCategory.BANNER)}
            />
          }
          hasFade
          label={brand.label}
          logoSlot={
            <BrandLogoField
              isGenerating={isGeneratingLogo}
              logoUrl={brand.logoUrl}
              name={brand.label}
              onGenerate={handleGenerateLogo}
              onUpload={() => handleOpenUploadModal(AssetCategory.LOGO)}
            />
          }
        />

        <SettingsSection>
          <SettingsRow htmlFor="brand-name" label={t('nameLabel')}>
            <Input
              id="brand-name"
              onBlur={() => saveText('label', brand.label)}
              onChange={(event) =>
                setDraft((d) => ({ ...d, label: event.target.value }))
              }
              value={draftOr('label', brand.label)}
            />
          </SettingsRow>

          <SettingsRow
            description={t('handleDescription')}
            htmlFor="brand-handle"
            label={t('handleLabel')}
          >
            <Input
              id="brand-handle"
              onBlur={() => {
                const value = draftOr('slug', brand.slug);
                if (value !== (brand.slug ?? '')) {
                  void handleUpdateHandle(value)
                    .catch(() => undefined)
                    .finally(() => releaseDraft('slug', value));
                }
              }}
              onChange={(event) =>
                setDraft((d) => ({ ...d, slug: event.target.value }))
              }
              value={draftOr('slug', brand.slug)}
            />
          </SettingsRow>

          <SettingsRow
            htmlFor="brand-description"
            isStacked
            label={t('descriptionLabel')}
          >
            <Textarea
              id="brand-description"
              onBlur={() => saveText('description', brand.description)}
              onChange={(event) =>
                setDraft((d) => ({ ...d, description: event.target.value }))
              }
              rows={4}
              value={draftOr('description', brand.description)}
            />
          </SettingsRow>

          <SettingsRow
            description={t('primaryColorDescription')}
            label={t('primaryColorLabel')}
          >
            <div className="flex items-center gap-2">
              <ColorInput
                aria-label={t('primaryColorLabel')}
                onBlur={() => saveText('primaryColor', brand.primaryColor)}
                onChange={(event) =>
                  setDraft((d) => ({ ...d, primaryColor: event.target.value }))
                }
                value={
                  draftOr('primaryColor', brand.primaryColor) ||
                  DEFAULT_PRIMARY_COLOR
                }
              />
              <Input
                aria-label={t('primaryColorHex')}
                className="w-28"
                onBlur={() => saveText('primaryColor', brand.primaryColor)}
                onChange={(event) =>
                  setDraft((d) => ({ ...d, primaryColor: event.target.value }))
                }
                value={draftOr('primaryColor', brand.primaryColor)}
              />
            </div>
          </SettingsRow>

          <SettingsRow
            description={t('publicProfileDescription')}
            label={t('publicProfileLabel')}
          >
            <BrandProfileVisibility
              isPublic={isPublicProfile}
              isUpdating={isUpdating}
              onCopy={() => profileUrl && handleCopy(profileUrl)}
              onToggle={(isPublic) =>
                save('scope', isPublic ? AssetScope.PUBLIC : AssetScope.BRAND)
              }
              profileUrl={profileUrl}
            />
          </SettingsRow>

          <SettingsRow
            description={t('publicAnalyticsDescription')}
            label={t('publicAnalytics')}
          >
            <Switch
              aria-label={t('publicAnalytics')}
              isChecked={brand.isPublicAnalyticsEnabled !== false}
              isDisabled={isUpdating}
              onCheckedChange={(isEnabled) =>
                save('isPublicAnalyticsEnabled', isEnabled)
              }
            />
          </SettingsRow>
        </SettingsSection>
      </div>

      <LazyModalBrandGenerate
        brandId={brandId}
        cost={generateCost}
        onConfirm={handleGenerateConfirm}
        type={generateModalType || 'banner'}
      />
    </Container>
  );
}
