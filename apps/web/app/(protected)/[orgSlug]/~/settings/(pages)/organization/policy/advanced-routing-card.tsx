import { formatCreditCostEstimate } from '@genfeedai/contracts/constants';
import ModelSelectItem from '@ui/models/ModelSelectItem';
import ModelSelectValue from '@ui/models/ModelSelectValue';
import { InlineMessage } from '@ui/primitives/inline-message';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@ui/primitives/select';
import { Skeleton } from '@ui/primitives/skeleton';
import { Switch } from '@ui/primitives/switch';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import AgentModelLockNotice from '@/features/settings/components/agent-model-lock-notice/AgentModelLockNotice';
import MixedBadge from '@/features/settings/modal/MixedBadge';
import type {
  AdvancedRoutingCardProps,
  ModelOverridePickerProps,
} from '@/props/settings/model-routing.props';

const AUTO_MODEL_SELECT_VALUE = '__auto__';
const UNRESOLVED_MODEL_SELECT_VALUE = '__unresolved__';

/** Controlled `<Select>` value for an override: resolved key, unresolved marker, or Auto. */
function toSelectValue(
  resolvedOverride: string,
  unresolvedKey: string | null,
): string {
  if (resolvedOverride) {
    return resolvedOverride;
  }
  return unresolvedKey
    ? UNRESOLVED_MODEL_SELECT_VALUE
    : AUTO_MODEL_SELECT_VALUE;
}

/**
 * One override selector: the catalog-loading skeleton, the free-tier lock
 * notice (thinking only), the real `Select`, or the unresolved-override
 * notice — never a bare "Auto" for a field that actually has a stored value
 * this picker just can't validate yet.
 */
function ModelOverridePicker({
  autoOptionLabel,
  isModelCatalogLoading,
  onOverrideChange,
  options,
  override,
  renderOptionLabel,
  unresolvedKey,
  unresolvedNotice,
  unresolvedOptionLabel,
}: ModelOverridePickerProps) {
  if (isModelCatalogLoading) {
    return <Skeleton className="mt-2 h-9 w-full rounded" />;
  }

  // The unresolved-marker option is disabled and never emitted by
  // onValueChange from a real Select, but the handler guards it too so
  // picking it can never be mistaken for an explicit Auto/clear action.
  function handleValueChange(value: string): void {
    if (value === UNRESOLVED_MODEL_SELECT_VALUE) {
      return;
    }
    onOverrideChange(value === AUTO_MODEL_SELECT_VALUE ? '' : value);
  }

  return (
    <>
      <Select
        value={toSelectValue(override, unresolvedKey)}
        onValueChange={handleValueChange}
      >
        <SelectTrigger className="w-full mt-2">
          <ModelSelectValue modelKey={override} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={AUTO_MODEL_SELECT_VALUE}>
            {autoOptionLabel}
          </SelectItem>
          {unresolvedKey ? (
            <SelectItem disabled value={UNRESOLVED_MODEL_SELECT_VALUE}>
              {unresolvedOptionLabel}
            </SelectItem>
          ) : null}
          {options.map((option) => (
            <ModelSelectItem key={option.value} value={option.value}>
              {renderOptionLabel ? renderOptionLabel(option) : option.label}
            </ModelSelectItem>
          ))}
        </SelectContent>
      </Select>
      {unresolvedKey ? (
        <InlineMessage className="mt-1" role="none" size="xs" tone="warning">
          {unresolvedNotice}
        </InlineMessage>
      ) : null}
    </>
  );
}

export default function AdvancedRoutingCard({
  agentModelAccess,
  allowAdvancedOverrides,
  generationModelOptions,
  generationModelOverride,
  generationModelOverrideUnresolvedKey,
  isAllowAdvancedOverridesMixed = false,
  isGenerationModelOverrideMixed = false,
  isModelCatalogLoading,
  isReviewModelOverrideMixed = false,
  isSaving,
  isThinkingModelOverrideMixed = false,
  modelCostEstimates,
  onAllowAdvancedOverridesChange,
  onGenerationModelOverrideChange,
  onReviewModelOverrideChange,
  onThinkingModelOverrideChange,
  reviewModelOptions,
  reviewModelOverride,
  reviewModelOverrideUnresolvedKey,
  thinkingModelOptions,
  thinkingModelOverride,
  thinkingModelOverrideUnresolvedKey,
}: AdvancedRoutingCardProps) {
  const translate = useTranslations('pages.settings.policy.advancedRouting');
  const lockedModelLabel = agentModelAccess?.isLocked
    ? (agentModelAccess.lockedModelLabel ?? agentModelAccess.lockedModelKey)
    : null;
  const autoOption = translate('autoOption');

  return (
    <SettingsSection title={translate('cardLabel')}>
      <SettingsRow
        badge={
          isAllowAdvancedOverridesMixed ? (
            <MixedBadge testId="mixed-badge-allow-advanced-overrides" />
          ) : null
        }
        description={translate('exposeDescription')}
        label={translate('exposeLabel')}
      >
        <Switch
          aria-label={translate('exposeLabel')}
          isChecked={allowAdvancedOverrides}
          isDisabled={isSaving}
          onChange={(event) =>
            onAllowAdvancedOverridesChange(event.target.checked)
          }
        />
      </SettingsRow>

      {allowAdvancedOverrides ? (
        <>
          <SettingsRow
            badge={
              isThinkingModelOverrideMixed ? (
                <MixedBadge testId="mixed-badge-thinking-model-override" />
              ) : null
            }
            description={translate('thinkingModelDescription')}
            label={translate('thinkingModelLabel')}
          >
            {lockedModelLabel ? (
              <AgentModelLockNotice lockedModelLabel={lockedModelLabel} />
            ) : (
              <ModelOverridePicker
                autoOptionLabel={autoOption}
                isModelCatalogLoading={isModelCatalogLoading}
                onOverrideChange={onThinkingModelOverrideChange}
                options={thinkingModelOptions}
                override={thinkingModelOverride}
                renderOptionLabel={(option) => {
                  const estimate = modelCostEstimates[option.value];
                  return estimate === undefined
                    ? option.label
                    : `${option.label} · ${formatCreditCostEstimate(estimate, { unit: 'credits / message' })}`;
                }}
                unresolvedKey={thinkingModelOverrideUnresolvedKey}
                unresolvedNotice={translate('unresolvedModelNotice', {
                  model: thinkingModelOverrideUnresolvedKey ?? '',
                })}
                unresolvedOptionLabel={translate('unresolvedModelOption', {
                  model: thinkingModelOverrideUnresolvedKey ?? '',
                })}
              />
            )}
          </SettingsRow>

          <SettingsRow
            badge={
              isGenerationModelOverrideMixed ? (
                <MixedBadge testId="mixed-badge-generation-model-override" />
              ) : null
            }
            description={translate('generationModelDescription')}
            label={translate('generationModelLabel')}
          >
            <ModelOverridePicker
              autoOptionLabel={autoOption}
              isModelCatalogLoading={isModelCatalogLoading}
              onOverrideChange={onGenerationModelOverrideChange}
              options={generationModelOptions}
              override={generationModelOverride}
              unresolvedKey={generationModelOverrideUnresolvedKey}
              unresolvedNotice={translate('unresolvedModelNotice', {
                model: generationModelOverrideUnresolvedKey ?? '',
              })}
              unresolvedOptionLabel={translate('unresolvedModelOption', {
                model: generationModelOverrideUnresolvedKey ?? '',
              })}
            />
          </SettingsRow>

          <SettingsRow
            badge={
              isReviewModelOverrideMixed ? (
                <MixedBadge testId="mixed-badge-review-model-override" />
              ) : null
            }
            description={translate('reviewModelDescription')}
            label={translate('reviewModelLabel')}
          >
            <ModelOverridePicker
              autoOptionLabel={autoOption}
              isModelCatalogLoading={isModelCatalogLoading}
              onOverrideChange={onReviewModelOverrideChange}
              options={reviewModelOptions}
              override={reviewModelOverride}
              unresolvedKey={reviewModelOverrideUnresolvedKey}
              unresolvedNotice={translate('unresolvedModelNotice', {
                model: reviewModelOverrideUnresolvedKey ?? '',
              })}
              unresolvedOptionLabel={translate('unresolvedModelOption', {
                model: reviewModelOverrideUnresolvedKey ?? '',
              })}
            />
          </SettingsRow>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{translate('offHint')}</p>
      )}
    </SettingsSection>
  );
}
