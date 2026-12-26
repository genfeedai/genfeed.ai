'use client';

import type { AgentProfilePlatformOverrideFieldsProps } from '@props/pages/brand-detail.props';
import ModelSelectValue from '@ui/models/ModelSelectValue';
import { EditableText } from '@ui/primitives/editable-text';
import { Label } from '@ui/primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { useTranslations } from 'next-intl';
import TextModelSelectItems from '@/features/models/components/models/TextModelSelectItems';

const AUTO_MODEL_SELECT_VALUE = '__auto__';

export default function AgentProfilePlatformOverrideFields({
  textModelOptions,
  isDisabled,
  onSave,
  onSelectChange,
  override,
  platformValue,
}: AgentProfilePlatformOverrideFieldsProps) {
  const translate = useTranslations('pages.brandKitSettings.writingVoice');

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Label
          className="text-xs"
          htmlFor={`${platformValue}-canonical-source`}
        >
          {translate('voiceSourceOverride')}
        </Label>
        <Select
          disabled={isDisabled}
          value={override.canonicalSource || AUTO_MODEL_SELECT_VALUE}
          onValueChange={(value) =>
            onSelectChange(
              platformValue,
              'canonicalSource',
              value === AUTO_MODEL_SELECT_VALUE ? '' : value,
            )
          }
        >
          <SelectTrigger
            id={`${platformValue}-canonical-source`}
            className="w-full"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={AUTO_MODEL_SELECT_VALUE}>
              {translate('inheritBrandVoiceSource')}
            </SelectItem>
            <SelectItem value="brand">{translate('brand')}</SelectItem>
            <SelectItem value="founder">{translate('founder')}</SelectItem>
            <SelectItem value="hybrid">{translate('hybrid')}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label className="text-xs" htmlFor={`${platformValue}-default-model`}>
          {translate('modelOverride')}
        </Label>
        <Select
          disabled={isDisabled}
          value={override.defaultModel || AUTO_MODEL_SELECT_VALUE}
          onValueChange={(value) =>
            onSelectChange(
              platformValue,
              'defaultModel',
              value === AUTO_MODEL_SELECT_VALUE ? '' : value,
            )
          }
        >
          <SelectTrigger
            id={`${platformValue}-default-model`}
            className="w-full"
          >
            <ModelSelectValue modelKey={override.defaultModel}>
              {
                textModelOptions.find(
                  ({ value }) => value === override.defaultModel,
                )?.label
              }
            </ModelSelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={AUTO_MODEL_SELECT_VALUE}>
              {translate('auto')}
            </SelectItem>
            <TextModelSelectItems
              options={textModelOptions}
              savedKey={override.defaultModel}
            />
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label className="text-xs" htmlFor={`${platformValue}-tone`}>
          {translate('toneOverride')}
        </Label>
        <EditableText
          ariaLabel={`${platformValue} Tone Override`}
          displayClassName="text-sm"
          isDisabled={isDisabled}
          onSave={(value) => onSave(platformValue, 'tone', value)}
          value={override.tone}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label className="text-xs" htmlFor={`${platformValue}-style`}>
          {translate('styleOverride')}
        </Label>
        <EditableText
          ariaLabel={`${platformValue} Style Override`}
          displayClassName="text-sm"
          isDisabled={isDisabled}
          onSave={(value) => onSave(platformValue, 'style', value)}
          value={override.style}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label className="text-xs" htmlFor={`${platformValue}-frequency`}>
          {translate('frequencyOverride')}
        </Label>
        <EditableText
          ariaLabel={`${platformValue} Frequency Override`}
          displayClassName="text-sm"
          isDisabled={isDisabled}
          onSave={(value) => onSave(platformValue, 'frequency', value)}
          value={override.frequency}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label className="text-xs" htmlFor={`${platformValue}-audience`}>
          {translate('audienceOverride')}
        </Label>
        <EditableText
          ariaLabel={`${platformValue} Audience Override`}
          displayClassName="text-sm"
          isDisabled={isDisabled}
          onSave={(value) => onSave(platformValue, 'audience', value)}
          placeholder={translate('developersOperators')}
          value={override.audience}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label className="text-xs" htmlFor={`${platformValue}-goals`}>
          {translate('goalsOverride')}
        </Label>
        <EditableText
          ariaLabel={`${platformValue} Goals Override`}
          displayClassName="text-sm"
          isDisabled={isDisabled}
          onSave={(value) => onSave(platformValue, 'goals', value)}
          placeholder={translate('engagementLeads')}
          value={override.goals}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label
          className="text-xs"
          htmlFor={`${platformValue}-messaging-pillars`}
        >
          {translate('messagingPillarsOverride')}
        </Label>
        <EditableText
          ariaLabel={`${platformValue} Messaging Pillars Override`}
          displayClassName="text-sm"
          isDisabled={isDisabled}
          onSave={(value) => onSave(platformValue, 'messagingPillars', value)}
          placeholder={translate('clarityProof')}
          value={override.messagingPillars}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label className="text-xs" htmlFor={`${platformValue}-approved-hooks`}>
          {translate('approvedHooksOverride')}
        </Label>
        <EditableText
          ariaLabel={`${platformValue} Approved Hooks Override`}
          displayClassName="text-sm"
          isDisabled={isDisabled}
          onSave={(value) => onSave(platformValue, 'approvedHooks', value)}
          placeholder={translate('clarityProof')}
          value={override.approvedHooks}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label className="text-xs" htmlFor={`${platformValue}-banned-phrases`}>
          {translate('bannedPhrasesOverride')}
        </Label>
        <EditableText
          ariaLabel={`${platformValue} Banned Phrases Override`}
          displayClassName="text-sm"
          isDisabled={isDisabled}
          onSave={(value) => onSave(platformValue, 'bannedPhrases', value)}
          placeholder={translate('clickbaitJargon')}
          value={override.bannedPhrases}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label
          className="text-xs"
          htmlFor={`${platformValue}-do-not-sound-like`}
        >
          {translate('avoidOverride')}
        </Label>
        <EditableText
          ariaLabel={`${platformValue} Avoid Override`}
          displayClassName="text-sm"
          isDisabled={isDisabled}
          onSave={(value) => onSave(platformValue, 'doNotSoundLike', value)}
          placeholder={translate('clickbaitJargon')}
          value={override.doNotSoundLike}
        />
      </div>
    </>
  );
}
