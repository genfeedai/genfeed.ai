'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useSettingsHref } from '@genfeedai/hooks/navigation/use-settings-href';
import Container from '@ui/layout/container/Container';
import { Button } from '@ui/primitives/button';
import SettingsSection from '@ui/settings/SettingsSection';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import BrandWritingVoiceEditor from '@/features/brands/components/brand-kit/writing-voice/BrandWritingVoiceEditor';
import BrandDetailDefaultModelsCard from '@/features/brands/components/sidebar/BrandDetailDefaultModelsCard';
import BrandDetailIdentityCard from '@/features/brands/components/sidebar/BrandDetailIdentityCard';
import BrandWritingModelsSection from '@/features/brands/components/sidebar/BrandWritingModelsSection';
import BrandDetailSystemPrompt from '@/features/brands/components/system-prompt/BrandDetailSystemPrompt';
import { useBrandDetail } from '@/hooks/pages/use-brand-detail/use-brand-detail';

export default function AgentDefaults() {
  const t = useTranslations('pages.brandAgentSettings');
  const { brand, brandId, handleCopy, handleRefreshBrand } = useBrandDetail();
  const href = useSettingsHref();
  if (!brand) return null;
  return (
    <Container fullWidth label={t('defaults')}>
      <div className="flex flex-col gap-10">
        <SettingsSection
          action={
            <Button
              asChild
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            >
              <Link href={href(APP_ROUTES.SETTINGS.BRAND_KIT_VOICE)}>
                {t('writingVoice')}
              </Link>
            </Button>
          }
          description={t('defaultsVoiceNote')}
          title={t('defaultsTitle')}
        />
        <BrandDetailIdentityCard
          brand={brand}
          brandId={brandId}
          onRefreshBrand={() => handleRefreshBrand()}
        />
        <BrandDetailDefaultModelsCard
          brand={brand}
          onRefreshBrand={() => handleRefreshBrand()}
        />
        <BrandWritingModelsSection
          brand={brand}
          onRefreshBrand={() => handleRefreshBrand()}
        />
        <BrandWritingVoiceEditor
          key={brandId}
          brand={brand}
          brandId={brandId}
          section="agent"
          onRefreshBrand={() => handleRefreshBrand()}
        />
        {brand.text ? (
          <BrandDetailSystemPrompt text={brand.text} onCopy={handleCopy} />
        ) : null}
      </div>
    </Container>
  );
}
