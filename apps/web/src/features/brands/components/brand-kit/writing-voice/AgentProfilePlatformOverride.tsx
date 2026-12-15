'use client';

import type { AgentProfilePlatformOverrideProps } from '@props/pages/brand-detail.props';
import { useTranslations } from 'next-intl';
import AgentProfilePlatformOverrideFields from './AgentProfilePlatformOverrideFields';
import AgentProfilePlatformOverrideWideFields from './AgentProfilePlatformOverrideWideFields';

export default function AgentProfilePlatformOverride({
  textModelOptions,
  isDisabled,
  label,
  onSave,
  onSelectChange,
  override,
  platformValue,
  showHeader = true,
}: AgentProfilePlatformOverrideProps) {
  const translate = useTranslations('pages.brandKitSettings.writingVoice');

  return (
    <div className="flex flex-col gap-5">
      {showHeader ? (
        <div className="flex items-center justify-between gap-3">
          <h4 className="text-sm font-medium">{label}</h4>
          <span className="text-xs text-muted-foreground">
            {translate('optionalOverride')}
          </span>
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        <AgentProfilePlatformOverrideFields
          textModelOptions={textModelOptions}
          isDisabled={isDisabled}
          onSave={onSave}
          onSelectChange={onSelectChange}
          override={override}
          platformValue={platformValue}
        />
        <AgentProfilePlatformOverrideWideFields
          isDisabled={isDisabled}
          onSave={onSave}
          override={override}
          platformValue={platformValue}
        />
      </div>
    </div>
  );
}
