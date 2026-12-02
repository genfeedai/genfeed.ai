'use client';

import type { AgentProfilePlatformOverrideWideFieldsProps } from '@props/pages/brand-detail.props';
import { EditableText } from '@ui/primitives/editable-text';
import { Label } from '@ui/primitives/label';
import { useTranslations } from 'next-intl';

export default function AgentProfilePlatformOverrideWideFields({
  isDisabled,
  onSave,
  override,
  platformValue,
}: AgentProfilePlatformOverrideWideFieldsProps) {
  const translate = useTranslations('pages.brandKitSettings.writingVoice');

  return (
    <>
      <div className="flex flex-col gap-1.5 md:col-span-2">
        <Label className="text-xs" htmlFor={`${platformValue}-content-types`}>
          {translate('contentTypesOverride')}
        </Label>
        <EditableText
          ariaLabel={`${platformValue} Content Types Override`}
          displayClassName="text-sm"
          isDisabled={isDisabled}
          onSave={(value) => onSave(platformValue, 'contentTypes', value)}
          placeholder={translate('threadReelExplainer')}
          value={override.contentTypes}
        />
      </div>

      <div className="flex flex-col gap-1.5 md:col-span-2">
        <Label className="text-xs" htmlFor={`${platformValue}-writing-rules`}>
          {translate('writingRulesOverride')}
        </Label>
        <EditableText
          ariaLabel={`${platformValue} Writing Rules Override`}
          displayClassName="text-sm"
          isDisabled={isDisabled}
          onSave={(value) => onSave(platformValue, 'writingRules', value)}
          placeholder={translate('leadWithAClaimUse')}
          value={override.writingRules}
        />
      </div>

      <div className="flex flex-col gap-1.5 md:col-span-2">
        <Label className="text-xs" htmlFor={`${platformValue}-persona`}>
          {translate('personaOverride')}
        </Label>
        <EditableText
          ariaLabel={`${platformValue} Persona Override`}
          className="w-full"
          displayClassName="text-sm leading-6"
          isDisabled={isDisabled}
          isMultiline
          onSave={(value) => onSave(platformValue, 'persona', value)}
          value={override.persona}
        />
      </div>

      <div className="flex flex-col gap-1.5 md:col-span-2">
        <Label className="text-xs" htmlFor={`${platformValue}-sample-output`}>
          {translate('sampleOutputOverride')}
        </Label>
        <EditableText
          ariaLabel={`${platformValue} Sample Output Override`}
          className="w-full"
          displayClassName="text-sm leading-6"
          isDisabled={isDisabled}
          isMultiline
          onSave={(value) => onSave(platformValue, 'sampleOutput', value)}
          placeholder={translate('shortExampleOfHowThis')}
          value={override.sampleOutput}
        />
      </div>

      <div className="flex flex-col gap-1.5 md:col-span-2">
        <Label className="text-xs" htmlFor={`${platformValue}-exemplar-texts`}>
          {translate('exemplarTextsOverride')}
        </Label>
        <EditableText
          ariaLabel={`${platformValue} Exemplar Texts Override`}
          displayClassName="text-sm leading-6"
          isDisabled={isDisabled}
          isMultiline
          onSave={(value) => onSave(platformValue, 'exemplarTexts', value)}
          placeholder={translate('shortExampleOfAWinning')}
          value={override.exemplarTexts}
        />
      </div>
    </>
  );
}
