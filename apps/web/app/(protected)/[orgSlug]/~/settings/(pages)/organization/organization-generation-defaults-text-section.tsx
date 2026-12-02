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
import type { TextSectionProps } from '@/features/settings/props/organization-generation-defaults-text-section.props';

export default function OrganizationGenerationDefaultsTextSection({
  enabledModelIds,
  defaultModel,
  defaultModelReview,
  defaultModelUpdate,
  onDefaultModelChange,
  onDefaultModelReviewChange,
  onDefaultModelUpdateChange,
}: TextSectionProps) {
  const translate = useTranslations(
    'pages.organizationSettings.generationDefaults',
  );

  return (
    <SettingsSection
      variant="subsection"
      description={translate('controlsTheBaselineModelsUsed')}
      title={translate('textContent')}
    >
      <SettingsRow
        htmlFor="org-default-content-model"
        label={translate('contentGenerationModel')}
      >
        <Select
          onValueChange={(value) =>
            onDefaultModelChange(value === 'none' ? '' : value)
          }
          value={defaultModel || 'none'}
        >
          <SelectTrigger id="org-default-content-model" className="w-full">
            <SelectValue placeholder={translate('selectATextModel')} />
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
        htmlFor="org-default-content-review-model"
        label={translate('contentReviewModel')}
      >
        <Select
          onValueChange={(value) =>
            onDefaultModelReviewChange(value === 'none' ? '' : value)
          }
          value={defaultModelReview || 'none'}
        >
          <SelectTrigger
            id="org-default-content-review-model"
            className="w-full"
          >
            <SelectValue placeholder={translate('selectAReviewModel')} />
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
        htmlFor="org-default-content-revision-model"
        label={translate('contentRevisionModel')}
      >
        <Select
          onValueChange={(value) =>
            onDefaultModelUpdateChange(value === 'none' ? '' : value)
          }
          value={defaultModelUpdate || 'none'}
        >
          <SelectTrigger
            id="org-default-content-revision-model"
            className="w-full"
          >
            <SelectValue placeholder={translate('selectARevisionModel')} />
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
