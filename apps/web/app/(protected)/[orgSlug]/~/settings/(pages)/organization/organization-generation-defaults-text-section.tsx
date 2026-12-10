import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import MixedBadge from '@/features/settings/modal/MixedBadge';
import type { TextSectionProps } from '@/features/settings/props/organization-generation-defaults-text-section.props';

export default function OrganizationGenerationDefaultsTextSection({
  enabledModelIds,
  defaultModel,
  defaultModelReview,
  defaultModelUpdate,
  mixedFields,
  onDefaultModelChange,
  onDefaultModelReviewChange,
  onDefaultModelUpdateChange,
}: TextSectionProps) {
  const translate = useTranslations(
    'pages.organizationSettings.generationDefaults',
  );
  const translateMultiOrg = useTranslations('common.settings.multiOrg');

  const isDefaultModelMixed = Boolean(mixedFields?.has('defaultModel'));
  const isDefaultModelReviewMixed = Boolean(
    mixedFields?.has('defaultModelReview'),
  );
  const isDefaultModelUpdateMixed = Boolean(
    mixedFields?.has('defaultModelUpdate'),
  );

  return (
    <SettingsSection
      variant="subsection"
      description={translate('controlsTheBaselineModelsUsed')}
      title={translate('textContent')}
    >
      <SettingsRow
        badge={
          isDefaultModelMixed ? (
            <MixedBadge testId="mixed-badge-defaultModel" />
          ) : null
        }
        htmlFor="org-default-content-model"
        label={translate('contentGenerationModel')}
      >
        <Select
          onValueChange={(value) =>
            onDefaultModelChange(value === 'none' ? '' : value)
          }
          value={isDefaultModelMixed ? '' : defaultModel || 'none'}
        >
          <SelectTrigger id="org-default-content-model" className="w-full">
            <SelectValue
              placeholder={
                isDefaultModelMixed
                  ? translateMultiOrg('mixed')
                  : translate('selectATextModel')
              }
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">
              {translate('useSystemDefault')}
            </SelectItem>
            {enabledModelIds.map((model) => (
              <SelectItem key={model} value={model}>
                {model}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>

      <SettingsRow
        badge={
          isDefaultModelReviewMixed ? (
            <MixedBadge testId="mixed-badge-defaultModelReview" />
          ) : null
        }
        htmlFor="org-default-content-review-model"
        label={translate('contentReviewModel')}
      >
        <Select
          onValueChange={(value) =>
            onDefaultModelReviewChange(value === 'none' ? '' : value)
          }
          value={isDefaultModelReviewMixed ? '' : defaultModelReview || 'none'}
        >
          <SelectTrigger
            id="org-default-content-review-model"
            className="w-full"
          >
            <SelectValue
              placeholder={
                isDefaultModelReviewMixed
                  ? translateMultiOrg('mixed')
                  : translate('selectAReviewModel')
              }
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">
              {translate('useSystemDefault')}
            </SelectItem>
            {enabledModelIds.map((model) => (
              <SelectItem key={model} value={model}>
                {model}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>

      <SettingsRow
        badge={
          isDefaultModelUpdateMixed ? (
            <MixedBadge testId="mixed-badge-defaultModelUpdate" />
          ) : null
        }
        htmlFor="org-default-content-revision-model"
        label={translate('contentRevisionModel')}
      >
        <Select
          onValueChange={(value) =>
            onDefaultModelUpdateChange(value === 'none' ? '' : value)
          }
          value={isDefaultModelUpdateMixed ? '' : defaultModelUpdate || 'none'}
        >
          <SelectTrigger
            id="org-default-content-revision-model"
            className="w-full"
          >
            <SelectValue
              placeholder={
                isDefaultModelUpdateMixed
                  ? translateMultiOrg('mixed')
                  : translate('selectARevisionModel')
              }
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">
              {translate('useSystemDefault')}
            </SelectItem>
            {enabledModelIds.map((model) => (
              <SelectItem key={model} value={model}>
                {model}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>

      <p className="text-xs text-muted-foreground">
        {translate('autoKeepsTheSystemSelected')}
      </p>
    </SettingsSection>
  );
}
