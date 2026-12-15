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
    description: 'copywritingDescription',
    field: 'defaultCopywritingModel',
    id: 'org-default-copywriting-model',
    label: 'copywritingModel',
    placeholder: 'selectATextModel',
  },
  {
    description: 'rewritingDescription',
    field: 'defaultRewritingModel',
    id: 'org-default-rewriting-model',
    label: 'rewritingModel',
    placeholder: 'selectATextModel',
  },
  {
    description: 'agentTextDescription',
    field: 'defaultModel',
    id: 'org-default-content-model',
    label: 'agentTextModel',
    placeholder: 'selectATextModel',
  },
  {
    description: null,
    field: 'defaultModelReview',
    id: 'org-default-content-review-model',
    label: 'contentReviewModel',
    placeholder: 'selectAReviewModel',
  },
  {
    description: null,
    field: 'defaultModelUpdate',
    id: 'org-default-content-revision-model',
    label: 'contentRevisionModel',
    placeholder: 'selectARevisionModel',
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
      {TEXT_ROWS.map(({ description, field, id, label, placeholder }) => {
        const isMixed = Boolean(mixedFields?.has(field));

        return (
          <SettingsRow
            key={field}
            badge={
              isMixed ? <MixedBadge testId={`mixed-badge-${field}`} /> : null
            }
            description={description ? translate(description) : undefined}
            htmlFor={id}
            label={translate(label)}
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
                      : translate(placeholder)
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
      })}

      <p className="text-xs text-muted-foreground">
        {translate('autoKeepsTheSystemSelected')}
      </p>
    </SettingsSection>
  );
}
