'use client';

import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import type { BrandDetailDefaultModelsCardProps } from '@props/pages/brand-detail.props';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { BrandsService } from '@services/social/brands.service';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@ui/primitives/select';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import DefaultModelSelectItems from '@/features/models/components/models/DefaultModelSelectItems';
import DefaultModelSelectValue from '@/features/models/components/models/DefaultModelSelectValue';
import { WRITING_MODEL_ROWS } from '@/features/models/constants/default-model-rows';
import {
  useEnabledTextModelOptions,
  useWritingModelValue,
} from '@/features/models/hooks/useEnabledTextModelOptions';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';

const INHERIT_VALUE = 'inherit';

type WritingModelField = (typeof WRITING_MODEL_ROWS)[number]['field'];

export default function BrandWritingModelsSection({
  brand,
  onRefreshBrand,
}: BrandDetailDefaultModelsCardProps) {
  const translate = useTranslations('pages.brandAgentSettings.writingModels');
  const { settings } = useOrganization();
  const textModelOptions = useEnabledTextModelOptions(
    settings?.enabledModelIds,
  );
  const readWritingModel = useWritingModelValue();
  const [isSaving, setIsSaving] = useState(false);
  const getBrandsService = useAuthedService((token: string) =>
    BrandsService.getInstance(token),
  );

  const handleChange = async (field: WritingModelField, value: string) => {
    setIsSaving(true);
    try {
      const service = await getBrandsService();
      await service.patch(brand.id, {
        [field]: value === INHERIT_VALUE ? null : value,
      });
      await onRefreshBrand?.();
    } catch (error) {
      logger.error('Failed to save the brand writing model', { error });
      NotificationsService.getInstance().error(translate('saveError'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <SettingsSection
      description={translate('description')}
      title={translate('title')}
    >
      {WRITING_MODEL_ROWS.map(({ descriptionKey, field, labelKey }) => (
        <SettingsRow
          key={field}
          description={translate(descriptionKey)}
          htmlFor={`brand-${field}`}
          label={translate(labelKey)}
        >
          <Select
            disabled={isSaving}
            onValueChange={(value) => handleChange(field, value)}
            value={readWritingModel(brand[field] ?? '') || INHERIT_VALUE}
          >
            <SelectTrigger id={`brand-${field}`} className="w-full">
              <DefaultModelSelectValue
                field={field}
                options={textModelOptions}
                savedKey={readWritingModel(brand[field] ?? '')}
              />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={INHERIT_VALUE}>
                {translate('inherit')}
              </SelectItem>
              <DefaultModelSelectItems
                field={field}
                options={textModelOptions}
                savedKey={readWritingModel(brand[field] ?? '')}
              />
            </SelectContent>
          </Select>
        </SettingsRow>
      ))}
    </SettingsSection>
  );
}
