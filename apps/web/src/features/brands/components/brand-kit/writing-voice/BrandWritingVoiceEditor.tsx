'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { getPlatformIcon } from '@helpers/ui/platform-icon/platform-icon.helper';
import type { BrandWritingVoiceEditorProps } from '@props/pages/brand-detail.props';
import ModelSelectValue from '@ui/models/ModelSelectValue';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import { EditableText } from '@ui/primitives/editable-text';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { MetaLine } from '@ui/typography/meta-line';
import { Pencil } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import TextModelSelectItems from '@/features/models/components/models/TextModelSelectItems';
import { useWritingModelValue } from '@/features/models/hooks/useEnabledTextModelOptions';
import AgentProfilePlatformOverride from './AgentProfilePlatformOverride';
import AgentProfilePromptingFields from './AgentProfilePromptingFields';
import AgentProfileVoiceFields from './AgentProfileVoiceFields';
import {
  EMPTY_PLATFORM_OVERRIDE,
  hasPlatformOverrideContent,
  PLATFORM_OPTIONS,
  useBrandWritingProfile,
} from './useBrandWritingProfile';

/**
 * Full-page brand writing voice + agent profile editor (`/settings/brand-kit#voice`).
 * Not speech/TTS — see Agent Defaults identity for default speaking voice.
 */
export default function BrandWritingVoiceEditor({
  brand,
  brandId,
  onRefreshBrand,
  section,
}: BrandWritingVoiceEditorProps) {
  const translateText = useTranslations('pages.brandKitSettings.writingVoice');

  const {
    AUTO_MODEL_SELECT_VALUE,
    form,
    handleCanonicalSourceChange,
    handleDefaultModelChange,
    handleFieldSave,
    handleGenerate,
    handlePlatformOverrideSave,
    handlePlatformOverrideSelectChange,
    handlePromptingSave,
    isGenerating,
    textModelOptions,
    voiceCorpus,
  } = useBrandWritingProfile({ brand, brandId, onRefreshBrand });
  const translate = useTranslations('pages.brandAgentProfile');
  const readWritingModel = useWritingModelValue();
  const contentModel = readWritingModel(form.defaultModel);

  const [selectedPlatform, setSelectedPlatform] = useState(
    PLATFORM_OPTIONS[0]?.value ?? 'twitter',
  );

  const selectedPlatformOption = useMemo(
    () =>
      PLATFORM_OPTIONS.find(
        (platform) => platform.value === selectedPlatform,
      ) ?? PLATFORM_OPTIONS[0],
    [selectedPlatform],
  );

  const selectedOverride =
    (selectedPlatformOption &&
      form.platformOverrides[selectedPlatformOption.value]) ||
    EMPTY_PLATFORM_OVERRIDE;

  const isSelectedConfigured = hasPlatformOverrideContent(selectedOverride);

  const configuredPlatforms = useMemo(
    () =>
      PLATFORM_OPTIONS.filter((platform) => {
        const override = form.platformOverrides[platform.value];
        return override ? hasPlatformOverrideContent(override) : false;
      }),
    [form.platformOverrides],
  );
  const showsVoiceHeading = !section || section === 'voice';

  return (
    <div className="mx-auto flex min-w-0 flex-col gap-10">
      {section !== 'agent' && (
        <SettingsSection
          title={showsVoiceHeading ? 'Brand voice' : ''}
          action={
            <div className="flex shrink-0 items-center gap-2">
              <Button
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
                onClick={handleGenerate}
                isLoading={isGenerating}
                isDisabled={isGenerating}
                icon={<Pencil className="size-3.5" />}
              >
                {translateText('generate')}
              </Button>
            </div>
          }
        >
          <div className="flex flex-col gap-2">
            <p className="text-xs leading-5 text-muted-foreground">
              {translateText('generateLearnsHowYouWrite')}
            </p>
            {voiceCorpus ? (
              <p className="text-xs leading-5 text-foreground">
                {translate('corpus.evidence', { label: voiceCorpus.label })}
              </p>
            ) : null}
            {voiceCorpus?.guidance ? (
              <Alert variant="warning" icon={false}>
                <AlertTitle>{translate('corpus.notEnoughPosts')}</AlertTitle>
                <AlertDescription className="text-xs leading-5">
                  {voiceCorpus.guidance}
                </AlertDescription>
              </Alert>
            ) : null}
          </div>
        </SettingsSection>
      )}

      {(!section || section === 'agent') && (
        <>
          <SettingsSection title={translateText('persona')}>
            <EditableText
              ariaLabel={translateText('persona')}
              className="w-full"
              displayClassName="text-sm leading-6"
              isDisabled={isGenerating}
              isMultiline
              onSave={(value) => handleFieldSave('persona', value)}
              placeholder={translateText('whatShouldThisBrandS')}
              value={form.persona}
            />
          </SettingsSection>

          <SettingsSection
            description={translateText('autoInheritsTheOrganizationContent')}
            title={translateText('contentModel')}
          >
            <Select
              value={contentModel || AUTO_MODEL_SELECT_VALUE}
              onValueChange={(value) =>
                handleDefaultModelChange(
                  value === AUTO_MODEL_SELECT_VALUE ? '' : value,
                )
              }
              disabled={isGenerating}
            >
              <SelectTrigger
                id="brand-agent-default-model"
                aria-label={translateText(
                  'brandContentGenerationModelOverride',
                )}
                className="w-full"
              >
                <ModelSelectValue modelKey={contentModel}>
                  {
                    textModelOptions.find(({ value }) => value === contentModel)
                      ?.label
                  }
                </ModelSelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={AUTO_MODEL_SELECT_VALUE}>
                  {translateText('auto')}
                </SelectItem>
                <TextModelSelectItems
                  options={textModelOptions}
                  savedKey={contentModel}
                />
              </SelectContent>
            </Select>
          </SettingsSection>
        </>
      )}

      {(!section || section === 'voice') && (
        <SettingsSection title={translateText('voiceFields')}>
          <AgentProfileVoiceFields
            voiceCanonicalSource={form.voiceCanonicalSource}
            voiceTone={form.voiceTone}
            voiceStyle={form.voiceStyle}
            voiceAudience={form.voiceAudience}
            voiceValues={form.voiceValues}
            voiceMessagingPillars={form.voiceMessagingPillars}
            voiceDoNotSoundLike={form.voiceDoNotSoundLike}
            voiceApprovedHooks={form.voiceApprovedHooks}
            voiceBannedPhrases={form.voiceBannedPhrases}
            voiceWritingRules={form.voiceWritingRules}
            voiceExemplarTexts={form.voiceExemplarTexts}
            voiceHashtags={form.voiceHashtags}
            voiceSampleOutput={form.voiceSampleOutput}
            isDisabled={isGenerating}
            onCanonicalSourceChange={handleCanonicalSourceChange}
            onFieldSave={handleFieldSave}
          />
        </SettingsSection>
      )}

      {(!section || section === 'strategy') && (
        <SettingsSection title={translateText('strategy')}>
          <SettingsRow
            htmlFor="brand-agent-content-types"
            label={translateText('contentTypes')}
          >
            <EditableText
              ariaLabel={translateText('contentTypes')}
              displayClassName="text-sm"
              isDisabled={isGenerating}
              onSave={(value) => handleFieldSave('strategyContentTypes', value)}
              placeholder={translateText('threadShortVideoArticle')}
              value={form.strategyContentTypes}
            />
          </SettingsRow>

          <SettingsRow
            htmlFor="brand-agent-platforms"
            label={translateText('targetPlatforms')}
          >
            <EditableText
              ariaLabel={translateText('targetPlatforms')}
              displayClassName="text-sm"
              isDisabled={isGenerating}
              onSave={(value) => handleFieldSave('strategyPlatforms', value)}
              placeholder={translateText('twitterLinkedinYoutube')}
              value={form.strategyPlatforms}
            />
          </SettingsRow>

          <SettingsRow
            htmlFor="brand-agent-frequency"
            label={translateText('frequency')}
          >
            <EditableText
              ariaLabel={translateText('frequency')}
              displayClassName="text-sm"
              isDisabled={isGenerating}
              onSave={(value) => handleFieldSave('frequency', value)}
              placeholder={translateText('daily')}
              value={form.frequency}
            />
          </SettingsRow>

          <SettingsRow
            htmlFor="brand-agent-goals"
            label={translateText('goals')}
          >
            <EditableText
              ariaLabel={translateText('goals')}
              displayClassName="text-sm"
              isDisabled={isGenerating}
              onSave={(value) => handleFieldSave('strategyGoals', value)}
              placeholder={translateText('awarenessLeadGen')}
              value={form.strategyGoals}
            />
          </SettingsRow>

          <SettingsRow
            htmlFor="brand-agent-offers"
            label={translateText('offers')}
          >
            <EditableText
              ariaLabel={translateText('offers')}
              displayClassName="text-sm"
              isDisabled={isGenerating}
              onSave={(value) => handleFieldSave('strategyOffers', value)}
              placeholder={translateText('offersPlaceholder')}
              value={form.strategyOffers}
            />
          </SettingsRow>

          <SettingsRow
            htmlFor="brand-agent-competitors"
            label={translateText('competitors')}
          >
            <EditableText
              ariaLabel={translateText('competitors')}
              displayClassName="text-sm"
              isDisabled={isGenerating}
              onSave={(value) => handleFieldSave('strategyCompetitors', value)}
              placeholder={translateText('competitorsPlaceholder')}
              value={form.strategyCompetitors}
            />
          </SettingsRow>

          <SettingsRow isStacked label={translate('topics.label')}>
            <EditableText
              ariaLabel={translate('topics.label')}
              displayClassName="text-sm"
              isDisabled={isGenerating}
              onSave={(value) => handleFieldSave('strategyTopics', value)}
              placeholder={translate('topics.placeholder')}
              value={form.strategyTopics}
            />
          </SettingsRow>
        </SettingsSection>
      )}

      {(!section || section === 'agent') && (
        <SettingsSection title={translate('prompting.title')}>
          <AgentProfilePromptingFields
            conversationStarters={form.promptingStarters}
            isDisabled={isGenerating}
            onSave={handlePromptingSave}
            seeds={form.promptingSeeds}
          />
        </SettingsSection>
      )}

      {section !== 'agent' && (
        <Collapsible>
          <CollapsibleTrigger>
            {translateText('platformOverrides')}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <SettingsSection title={translateText('platformOverrides')}>
              <div className="flex flex-col gap-5">
                <div className="flex flex-col gap-3">
                  <SettingsRow
                    htmlFor="brand-agent-platform-override-select"
                    label={translateText('platform')}
                  >
                    <Select
                      value={selectedPlatform}
                      onValueChange={setSelectedPlatform}
                      disabled={isGenerating}
                    >
                      <SelectTrigger
                        id="brand-agent-platform-override-select"
                        aria-label={translateText('platformOverrideChannel')}
                        className="w-full"
                      >
                        <SelectValue
                          placeholder={translateText('selectAPlatform')}
                        >
                          {selectedPlatformOption ? (
                            <span className="flex min-w-0 items-center gap-2">
                              {getPlatformIcon(
                                selectedPlatformOption.value,
                                'size-4 shrink-0',
                              )}
                              <span className="truncate">
                                {selectedPlatformOption.label}
                              </span>
                            </span>
                          ) : null}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {PLATFORM_OPTIONS.map((platform) => {
                          const isConfigured = configuredPlatforms.some(
                            (entry) => entry.value === platform.value,
                          );
                          return (
                            <SelectItem
                              key={platform.value}
                              value={platform.value}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                {getPlatformIcon(
                                  platform.value,
                                  'size-4 shrink-0',
                                )}
                                <MetaLine
                                  isInline
                                  isTruncated
                                  items={[
                                    platform.label,
                                    isConfigured ? 'configured' : null,
                                  ]}
                                />
                              </span>
                            </SelectItem>
                          );
                        })}
                      </SelectContent>
                    </Select>
                  </SettingsRow>
                  <p className="text-xs text-muted-foreground">
                    {isSelectedConfigured
                      ? `${selectedPlatformOption?.label ?? 'This channel'} has overrides.`
                      : `${selectedPlatformOption?.label ?? 'This channel'} inherits brand voice until you edit a field.`}
                  </p>
                  {configuredPlatforms.length > 0 ? (
                    <p className="text-xs text-muted-foreground">
                      {translateText('configured')}{' '}
                      {configuredPlatforms
                        .map((platform) => platform.label)
                        .join(', ')}
                    </p>
                  ) : null}
                </div>

                {selectedPlatformOption ? (
                  <AgentProfilePlatformOverride
                    key={selectedPlatformOption.value}
                    textModelOptions={textModelOptions}
                    label={selectedPlatformOption.label}
                    override={{
                      ...selectedOverride,
                      defaultModel: readWritingModel(
                        selectedOverride.defaultModel,
                      ),
                    }}
                    platformValue={selectedPlatformOption.value}
                    isDisabled={isGenerating}
                    showHeader={false}
                    onSave={handlePlatformOverrideSave}
                    onSelectChange={handlePlatformOverrideSelectChange}
                  />
                ) : null}
              </div>
            </SettingsSection>
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}
