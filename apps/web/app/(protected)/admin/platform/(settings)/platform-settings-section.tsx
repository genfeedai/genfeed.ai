'use client';

import { MARGIN_INPUT_MODES } from '@genfeedai/contracts';
import {
  parseTypedDecisionProvider,
  TYPED_DECISION_PROVIDER_NAMES,
} from '@genfeedai/contracts/constants';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import Field from '@ui/primitives/field';
import { Input } from '@ui/primitives/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { useTranslations } from 'next-intl';
import type { PlatformSettingsTab } from '@/features/admin/props/platform-settings.props';
import PlatformFeatureSettingsFields from './platform-feature-settings-fields';
import PlatformNumberSettingField from './platform-number-setting-field';
import { usePlatformSettings } from './platform-settings.provider';
import PlatformSettingsGroup from './platform-settings-group';
import SystemNotificationsPanel from './system-notifications-panel';

function BillingMargins() {
  const { margins } = usePlatformSettings();
  const translate = useTranslations('pages.platformSettings');

  return (
    <PlatformSettingsGroup title={translate('marginsHeading')}>
      <Field
        label={translate('marginInputModeLabel')}
        htmlFor="platform-margin-input-mode"
        helpText={translate('marginInputModeHelp')}
      >
        <Select
          value={margins.marginInputMode}
          onValueChange={margins.onModeChange}
        >
          <SelectTrigger id="platform-margin-input-mode">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MARGIN_INPUT_MODES.map((mode) => (
              <SelectItem key={mode} value={mode}>
                {translate(`margins.modeLabels.${mode}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field
        label={translate(`margins.generationLabel.${margins.modeUnit}`)}
        htmlFor="platform-margin-multiplier-generation"
        helpText={margins.generationReadout}
        error={margins.generationError}
      >
        <Input
          id="platform-margin-multiplier-generation"
          type="number"
          step="1"
          value={margins.generationPercentInput}
          onChange={(event) =>
            margins.onGenerationPercentInputChange(event.target.value)
          }
        />
      </Field>

      <Field
        label={translate(`margins.agentChatLabel.${margins.modeUnit}`)}
        htmlFor="platform-margin-multiplier-agent-chat"
        helpText={margins.agentChatReadout}
        error={margins.agentChatError}
      >
        <Input
          id="platform-margin-multiplier-agent-chat"
          type="number"
          step="1"
          value={margins.agentChatPercentInput}
          onChange={(event) =>
            margins.onAgentChatPercentInputChange(event.target.value)
          }
        />
      </Field>
    </PlatformSettingsGroup>
  );
}

function TypedDecisions() {
  const {
    featureSettings,
    onFeatureFieldValidityChange,
    onFeatureSettingsChange,
    onTypedDecisionProviderChange,
    typedDecisionProvider,
  } = usePlatformSettings();
  const translate = useTranslations('pages.platformSettings');

  return (
    <PlatformSettingsGroup
      title={translate('typedDecisionsHeading')}
      description={translate('typedDecisionsHelp')}
    >
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Field
          label={translate('typedDecisionLabel')}
          htmlFor="platform-typed-decision-provider"
          helpText={translate('typedDecisionHelp')}
        >
          <Select
            value={typedDecisionProvider}
            onValueChange={(value) =>
              onTypedDecisionProviderChange(parseTypedDecisionProvider(value))
            }
          >
            <SelectTrigger id="platform-typed-decision-provider">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TYPED_DECISION_PROVIDER_NAMES.map((provider) => (
                <SelectItem key={provider} value={provider}>
                  {translate(`typedDecisionProviders.${provider}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <PlatformNumberSettingField
          id="platform-typedDecisionTimeoutMs"
          label={translate('features.runtime.typedDecisionTimeoutMs')}
          min={1}
          max={60000}
          value={featureSettings.typedDecisionTimeoutMs}
          isInteger
          onValidityChange={onFeatureFieldValidityChange}
          onCommit={(value) => {
            if (value !== null) {
              onFeatureSettingsChange({
                ...featureSettings,
                typedDecisionTimeoutMs: value,
              });
            }
          }}
        />
      </div>
    </PlatformSettingsGroup>
  );
}

/**
 * The fields of one /admin/platform page, in two columns from the `lg` width.
 * Every page edits the layout's single copy of the settings, which saves
 * itself after each change, so there is no form to submit.
 */
export default function PlatformSettingsSection({
  tab,
}: {
  tab: PlatformSettingsTab;
}) {
  const settings = usePlatformSettings();

  if (settings.isLoading) {
    return <SkeletonCard showImage={false} />;
  }

  return (
    <div className="gap-x-12 lg:columns-2">
      {tab === 'notifications' ? <SystemNotificationsPanel /> : null}
      {tab === 'billing' ? <BillingMargins /> : null}
      {tab === 'ai' ? <TypedDecisions /> : null}
      <PlatformFeatureSettingsFields
        brandVisionModels={settings.brandVisionModels}
        isEmailDeliveryConfigured={settings.isEmailDeliveryConfigured}
        onChange={settings.onFeatureSettingsChange}
        onValidityChange={settings.onFeatureFieldValidityChange}
        section={tab}
        settings={settings.featureSettings}
        xMentionAccounts={settings.xMentionAccounts}
      />
    </div>
  );
}
