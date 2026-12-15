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
import TextModelSelectItems from '@/features/models/components/models/TextModelSelectItems';
import MixedBadge from '@/features/settings/modal/MixedBadge';
import type { TextSectionProps } from '@/features/settings/props/organization-generation-defaults-text-section.props';

const TEXT_ROWS = [
  {
    descriptionKey: 'copywritingDescription',
    field: 'defaultCopywritingModel',
    id: 'org-default-copywriting-model',
    labelKey: 'copywritingModel',
    placeholderKey: 'selectATextModel',
  },
  {
    descriptionKey: 'rewritingDescription',
    field: 'defaultRewritingModel',
    id: 'org-default-rewriting-model',
    labelKey: 'rewritingModel',
    placeholderKey: 'selectATextModel',
  },
  {
    descriptionKey: 'agentTextDescription',
    field: 'defaultModel',
    id: 'org-default-content-model',
    labelKey: 'agentTextModel',
    placeholderKey: 'selectATextModel',
  },
  {
    descriptionKey: null,
    field: 'defaultModelReview',
    id: 'org-default-content-review-model',
    labelKey: 'contentReviewModel',
    placeholderKey: 'selectAReviewModel',
  },
  {
    descriptionKey: null,
    field: 'defaultModelUpdate',
    id: 'org-default-content-revision-model',
    labelKey: 'contentRevisionModel',
    placeholderKey: 'selectARevisionModel',
  },
] as const;

export default function OrganizationGenerationDefaultsTextSection({
  textModelOptions,
  values,
  mixedFields,
  onChange,
}: TextSectionProps) {
  const translate = useTranslations(
    'pages.organizationSettings.generationDefaults',
  );
  const translateMultiOrg = useTranslations('common.settings.multiOrg');

  return (
    <SettingsSection
      variant="subsection"
      description={translate('controlsTheBaselineModelsUsed')}
      title={translate('textContent')}
    >
      {TEXT_ROWS.map(
        ({ descriptionKey, field, id, labelKey, placeholderKey }) => {
          const isMixed = Boolean(mixedFields?.has(field));

          return (
            <SettingsRow
              key={field}
              badge={
                isMixed ? <MixedBadge testId={`mixed-badge-${field}`} /> : null
              }
              description={
                descriptionKey ? translate(descriptionKey) : undefined
              }
              htmlFor={id}
              label={translate(labelKey)}
            >
              <Select
                onValueChange={(value) =>
                  onChange(field, value === 'none' ? '' : value)
                }
                value={isMixed ? '' : values[field] || 'none'}
              >
                <SelectTrigger id={id} className="w-full">
                  <SelectValue
                    placeholder={
                      isMixed
                        ? translateMultiOrg('mixed')
                        : translate(placeholderKey)
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">
                    {translate('useSystemDefault')}
                  </SelectItem>
                  <TextModelSelectItems
                    options={textModelOptions}
                    savedKey={values[field]}
                  />
                </SelectContent>
              </Select>
            </SettingsRow>
          );
        },
      )}

      <p className="text-xs text-muted-foreground">
        {translate('autoKeepsTheSystemSelected')}
      </p>
    </SettingsSection>
  );
}
