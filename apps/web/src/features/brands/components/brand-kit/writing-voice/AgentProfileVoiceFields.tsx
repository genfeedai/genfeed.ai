'use client';

import type { AgentProfileVoiceFieldsProps } from '@props/pages/brand-detail.props';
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

const CANONICAL_SOURCES = ['brand', 'founder', 'hybrid'] as const;

export default function AgentProfileVoiceFields({
  isDisabled,
  onCanonicalSourceChange,
  onFieldSave,
  voiceApprovedHooks,
  voiceAudience,
  voiceBannedPhrases,
  voiceCanonicalSource,
  voiceDoNotSoundLike,
  voiceExemplarTexts,
  voiceHashtags,
  voiceMessagingPillars,
  voiceSampleOutput,
  voiceStyle,
  voiceTone,
  voiceValues,
  voiceWritingRules,
}: AgentProfileVoiceFieldsProps) {
  const translate = useTranslations('pages.brandKitSettings.writingVoice');

  return (
    <>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="brand-agent-canonical-source">
            {translate('canonicalVoiceSource')}
          </Label>
          <Select
            disabled={isDisabled}
            value={voiceCanonicalSource}
            onValueChange={(value) => {
              const source = CANONICAL_SOURCES.find((entry) => entry === value);

              if (source) {
                onCanonicalSourceChange(source);
              }
            }}
          >
            <SelectTrigger id="brand-agent-canonical-source" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="brand">{translate('brand')}</SelectItem>
              <SelectItem value="founder">{translate('founder')}</SelectItem>
              <SelectItem value="hybrid">{translate('hybrid')}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="brand-agent-tone">{translate('tone')}</Label>
          <EditableText
            ariaLabel={translate('tone')}
            displayClassName="text-sm"
            isDisabled={isDisabled}
            onSave={(value) => onFieldSave('voiceTone', value)}
            value={voiceTone}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="brand-agent-style">{translate('style')}</Label>
          <EditableText
            ariaLabel={translate('style')}
            displayClassName="text-sm"
            isDisabled={isDisabled}
            onSave={(value) => onFieldSave('voiceStyle', value)}
            value={voiceStyle}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="brand-agent-audience">{translate('audience')}</Label>
          <EditableText
            ariaLabel={translate('audience')}
            displayClassName="text-sm"
            isDisabled={isDisabled}
            onSave={(value) => onFieldSave('voiceAudience', value)}
            placeholder={translate('foundersMarketers')}
            value={voiceAudience}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="brand-agent-values">{translate('values')}</Label>
          <EditableText
            ariaLabel={translate('values')}
            displayClassName="text-sm"
            isDisabled={isDisabled}
            onSave={(value) => onFieldSave('voiceValues', value)}
            placeholder={translate('claritySpeed')}
            value={voiceValues}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="brand-agent-messaging-pillars">
            {translate('messagingPillars')}
          </Label>
          <EditableText
            ariaLabel={translate('messagingPillars')}
            displayClassName="text-sm"
            isDisabled={isDisabled}
            onSave={(value) => onFieldSave('voiceMessagingPillars', value)}
            placeholder={translate('clarityProofSystemsThinking')}
            value={voiceMessagingPillars}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="brand-agent-do-not-sound-like">
            {translate('doNotSoundLike')}
          </Label>
          <EditableText
            ariaLabel={translate('doNotSoundLike')}
            displayClassName="text-sm"
            isDisabled={isDisabled}
            onSave={(value) => onFieldSave('voiceDoNotSoundLike', value)}
            placeholder={translate('buzzwordsHypeHeavyCopyCorporate')}
            value={voiceDoNotSoundLike}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="brand-agent-approved-hooks">
            {translate('approvedHooks')}
          </Label>
          <EditableText
            ariaLabel={translate('approvedHooks')}
            displayClassName="text-sm"
            isDisabled={isDisabled}
            onSave={(value) => onFieldSave('voiceApprovedHooks', value)}
            placeholder={translate('sayTheQuietPartOut')}
            value={voiceApprovedHooks}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="brand-agent-banned-phrases">
            {translate('bannedPhrases')}
          </Label>
          <EditableText
            ariaLabel={translate('bannedPhrases')}
            displayClassName="text-sm"
            isDisabled={isDisabled}
            onSave={(value) => onFieldSave('voiceBannedPhrases', value)}
            placeholder={translate('gameChangingAiUnlockYour')}
            value={voiceBannedPhrases}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="brand-agent-hashtags">{translate('hashtags')}</Label>
          <EditableText
            ariaLabel={translate('hashtags')}
            displayClassName="text-sm"
            isDisabled={isDisabled}
            onSave={(value) => onFieldSave('voiceHashtags', value)}
            placeholder={translate('hashtagsPlaceholder')}
            value={voiceHashtags}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="brand-agent-writing-rules">
            {translate('writingRules')}
          </Label>
          <EditableText
            ariaLabel={translate('writingRules')}
            displayClassName="text-sm"
            isDisabled={isDisabled}
            isMultiline
            onSave={(value) => onFieldSave('voiceWritingRules', value)}
            placeholder={translate('oneRulePerLineLead')}
            value={voiceWritingRules}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="brand-agent-exemplar-texts">
            {translate('exemplarTexts')}
          </Label>
          <EditableText
            ariaLabel={translate('exemplarTexts')}
            displayClassName="text-sm leading-6"
            isDisabled={isDisabled}
            isMultiline
            onSave={(value) => onFieldSave('voiceExemplarTexts', value)}
            placeholder={translate('oneRealPostPerBlock')}
            value={voiceExemplarTexts}
          />
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="brand-agent-sample-output">
          {translate('sampleOutput')}
        </Label>
        <EditableText
          ariaLabel={translate('sampleOutput')}
          className="w-full"
          displayClassName="text-sm leading-6"
          isDisabled={isDisabled}
          isMultiline
          onSave={(value) => onFieldSave('voiceSampleOutput', value)}
          placeholder={translate('writeARepresentativeExampleOf')}
          value={voiceSampleOutput}
        />
      </div>
    </>
  );
}
