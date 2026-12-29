'use client';

import { Badge } from '@ui/primitives/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@ui/primitives/select';
import { Switch } from '@ui/primitives/switch';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import { PERSONAL_SETTINGS_ANCHOR } from '@/config/personal-settings-anchor';
import DefaultModelSelectItems from '@/features/models/components/models/DefaultModelSelectItems';
import DefaultModelSelectValue from '@/features/models/components/models/DefaultModelSelectValue';
import {
  MEDIA_MODEL_CATEGORIES,
  MEDIA_MODEL_ROWS,
  modelsForDefaultRow,
  WRITING_MODEL_ROWS,
} from '@/features/models/constants/default-model-rows';
import {
  useEnabledTextModelOptions,
  useWritingModelValue,
} from '@/features/models/hooks/useEnabledTextModelOptions';
import { useRetiredModels } from '@/features/models/hooks/useRetiredModels';
import type { SettingsDefaultModelsCardProps } from '@/features/settings/props/settings-default-models-card.props';
import { useWorkflowModelCatalog } from '@/features/workflows/hooks/useWorkflowModelCatalog';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';

const INHERIT_VALUE = 'inherit';

/**
 * Settings → Personal: the model each task starts on for this person only. It
 * applies in every brand, so an unset row names no inherited model.
 */
export default function SettingsDefaultModelsCard({
  isSaving,
  onChange,
  settings,
}: SettingsDefaultModelsCardProps) {
  const translate = useTranslations('pages.settings.profile.defaultModels');
  const { settings: organizationSettings } = useOrganization();
  const textOptions = useEnabledTextModelOptions(
    organizationSettings?.enabledModelIds,
  );
  const { models } = useWorkflowModelCatalog(MEDIA_MODEL_CATEGORIES);
  const { getRetiredModel } = useRetiredModels();
  const readWritingModel = useWritingModelValue();

  const rows = [
    ...WRITING_MODEL_ROWS.map((row) => ({
      description: translate(row.descriptionKey),
      field: row.field,
      label: translate(row.labelKey),
      models: undefined,
      options: textOptions,
      readSaved: readWritingModel,
    })),
    ...MEDIA_MODEL_ROWS.map((row) => {
      const rowModels = modelsForDefaultRow(models, row.category);
      return {
        description: undefined,
        field: row.field,
        label: translate(row.labelKey),
        models: rowModels,
        readSaved: (savedKey: string) => savedKey,
        options: rowModels.map(({ key, label }) => ({ label, value: key })),
      };
    }),
  ];

  return (
    <SettingsSection
      description={translate('description')}
      title={translate('title')}
    >
      <SettingsRow
        description={translate('pickerDescription')}
        id={PERSONAL_SETTINGS_ANCHOR.MODEL_PICKER}
        label={translate('picker')}
      >
        <Switch
          aria-label={translate('picker')}
          isChecked={settings?.isAdvancedMode === true}
          isDisabled={isSaving}
          onCheckedChange={(isAdvancedMode) => onChange({ isAdvancedMode })}
        />
      </SettingsRow>
      {rows.map((row) => {
        const { description, field, label, models: rowModels, options } = row;
        const id = `personal-${field}`;
        const savedKey = row.readSaved(settings?.[field] ?? '');
        const isRetired = getRetiredModel(savedKey) !== null;

        return (
          <SettingsRow
            key={field}
            badge={
              isRetired ? (
                <Badge variant="warning">{translate('retired')}</Badge>
              ) : null
            }
            description={isRetired ? translate('retiredHelp') : description}
            htmlFor={id}
            label={label}
          >
            <Select
              disabled={isSaving}
              onValueChange={(value) =>
                onChange({ [field]: value === INHERIT_VALUE ? null : value })
              }
              value={savedKey || INHERIT_VALUE}
            >
              <SelectTrigger id={id} className="w-full">
                <DefaultModelSelectValue
                  field={field}
                  models={rowModels}
                  options={options}
                  savedKey={savedKey}
                />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={INHERIT_VALUE}>
                  {translate('inherit')}
                </SelectItem>
                <DefaultModelSelectItems
                  field={field}
                  models={rowModels}
                  options={options}
                  savedKey={savedKey}
                />
              </SelectContent>
            </Select>
          </SettingsRow>
        );
      })}
    </SettingsSection>
  );
}
