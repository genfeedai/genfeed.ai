'use client';

import SettingsSection from '@ui/settings/SettingsSection';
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
  if (!brand) return null;
  return (
    <div className="flex flex-col gap-10">
      <SettingsSection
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
  );
}
