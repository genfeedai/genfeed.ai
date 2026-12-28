import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@ui/primitives/select';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import DefaultModelSelectItems from '@/features/models/components/models/DefaultModelSelectItems';
import DefaultModelSelectValue from '@/features/models/components/models/DefaultModelSelectValue';
import { useWritingModelValue } from '@/features/models/hooks/useEnabledTextModelOptions';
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
  isReadOnly,
  mixedFields,
  onChange,
}: TextSectionProps) {
  const translate = useTranslations(
    'pages.organizationSettings.generationDefaults',
  );
  const translateMultiOrg = useTranslations('common.settings.multiOrg');
  const readWritingModel = useWritingModelValue();

  return (
    <SettingsSection
      variant="subsection"
      description={translate('controlsTheBaselineModelsUsed')}
      title={translate('textContent')}
    >
      {TEXT_ROWS.map(
        ({ descriptionKey, field, id, labelKey, placeholderKey }) => {
          const isMixed = Boolean(mixedFields?.has(field));
          const savedKey = isMixed ? '' : readWritingModel(values[field]);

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
                disabled={isReadOnly}
                onValueChange={(value) =>
                  onChange(field, value === 'none' ? '' : value)
                }
                value={isMixed ? '' : savedKey || 'none'}
              >
                <SelectTrigger id={id} className="w-full">
                  <DefaultModelSelectValue
                    field={field}
                    options={textModelOptions}
                    placeholder={
                      isMixed
                        ? translateMultiOrg('mixed')
                        : translate(placeholderKey)
                    }
                    savedKey={savedKey}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">
                    {translate('useSystemDefault')}
                  </SelectItem>
                  <DefaultModelSelectItems
                    field={field}
                    options={textModelOptions}
                    savedKey={readWritingModel(values[field])}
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
