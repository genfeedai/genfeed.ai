'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ModelCategory } from '@genfeedai/contracts';
import { isVoiceSpeechModel } from '@genfeedai/contracts/constants';
import type { IModel } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import type { BrandDetailDefaultModelsCardProps } from '@props/pages/brand-detail.props';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { OrganizationsService } from '@services/organization/organizations.service';
import { BrandsService } from '@services/social/brands.service';
import { Badge } from '@ui/primitives/badge';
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
import { useCallback, useState } from 'react';
import { ModelBrowserModal } from '@/components/models/ModelBrowserModal';
import RetiredModelAlert from '@/components/models/RetiredModelAlert';
import TextModelSelectItems from '@/features/models/components/models/TextModelSelectItems';
import { useRetiredModels } from '@/features/models/hooks/useRetiredModels';
import { useWorkflowModelCatalog } from '@/features/workflows/hooks/useWorkflowModelCatalog';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';

const INHERIT_VALUE = 'inherit';

const MEDIA_CATEGORIES = [
  ModelCategory.IMAGE,
  ModelCategory.IMAGE_EDIT,
  ModelCategory.VIDEO,
  ModelCategory.VOICE,
  ModelCategory.MUSIC,
] as const;

const MEDIA_ROWS = [
  {
    category: ModelCategory.IMAGE,
    field: 'defaultImageModel',
    labelKey: 'image',
  },
  {
    category: ModelCategory.IMAGE_EDIT,
    field: 'defaultImageEditModel',
    labelKey: 'imageEdit',
  },
  {
    category: ModelCategory.VIDEO,
    field: 'defaultVideoModel',
    labelKey: 'video',
  },
  {
    category: ModelCategory.VIDEO,
    field: 'defaultImageToVideoModel',
    labelKey: 'imageToVideo',
  },
  {
    category: ModelCategory.VOICE,
    field: 'defaultVoiceModel',
    labelKey: 'voice',
  },
  {
    category: ModelCategory.MUSIC,
    field: 'defaultMusicModel',
    labelKey: 'music',
  },
] as const;

type DefaultModelField = (typeof MEDIA_ROWS)[number]['field'];

interface RetiredPick {
  category: ModelCategory;
  field: DefaultModelField;
  isBrandOverride: boolean;
}

export default function BrandDetailDefaultModelsCard({
  brand,
  onRefreshBrand,
}: BrandDetailDefaultModelsCardProps) {
  const translateText = useTranslations(
    'pages.brandAgentSettings.defaultModels',
  );

  const translate = useTranslations('pages.models.retired');
  const notifications = NotificationsService.getInstance();
  const { organizationId } = useBrand();
  const { refresh, settings } = useOrganization();
  const { getRetiredModel } = useRetiredModels();
  const [pick, setPick] = useState<RetiredPick | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const catalog = useWorkflowModelCatalog(MEDIA_CATEGORIES);
  const getBrandsService = useAuthedService((token: string) =>
    BrandsService.getInstance(token),
  );
  const getOrganizationsService = useAuthedService((token: string) =>
    OrganizationsService.getInstance(token),
  );

  const modelsFor = (category: ModelCategory) =>
    catalog.models.filter(
      (model) =>
        model.category === category &&
        (category !== ModelCategory.VOICE || isVoiceSpeechModel(model.key)),
    );

  const handleChange = async (field: DefaultModelField, value: string) => {
    setIsSaving(true);
    try {
      const service = await getBrandsService();
      await service.patch(brand.id, {
        [field]: value === INHERIT_VALUE ? null : value,
      });
      await onRefreshBrand?.();
    } catch (error) {
      logger.error('Failed to save the brand default model', { error });
      notifications.error(translateText('saveError'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleSelect = useCallback(
    async (model: IModel) => {
      if (!pick) {
        return;
      }
      try {
        if (pick.isBrandOverride) {
          const service = await getBrandsService();
          await service.patch(brand.id, { [pick.field]: model.key });
          await onRefreshBrand?.();
        } else {
          if (!organizationId) {
            throw new Error('Organization context is unavailable');
          }
          const service = await getOrganizationsService();
          await service.patchSettings(organizationId, {
            [pick.field]: model.key,
          });
          await refresh();
        }
      } catch (error) {
        logger.error('Failed to save the replacement model', { error });
        notifications.error(translate('saveError'));
      } finally {
        setPick(null);
      }
    },
    [
      brand.id,
      getBrandsService,
      getOrganizationsService,
      notifications,
      onRefreshBrand,
      organizationId,
      pick,
      refresh,
      translate,
    ],
  );

  return (
    <SettingsSection
      description={translateText('description')}
      title={translateText('defaultModels')}
    >
      {MEDIA_ROWS.map(({ category, field, labelKey }) => {
        const brandValue = brand[field];
        const orgValue = settings?.[field];
        const retired = getRetiredModel(brandValue || orgValue);
        const options = modelsFor(category).map(({ key, label }) => ({
          label,
          value: key,
        }));
        const inheritedLabel =
          options.find((option) => option.value === orgValue)?.label ??
          orgValue;
        const sourceKey = brandValue
          ? 'fromBrand'
          : orgValue
            ? 'fromOrganization'
            : 'fromSystem';
        const id = `brand-${field}`;

        return (
          <div key={field} className="flex flex-col gap-2">
            <SettingsRow
              badge={
                retired ? (
                  <Badge variant="warning">{translate('badge')}</Badge>
                ) : null
              }
              description={translateText(sourceKey)}
              htmlFor={id}
              label={translateText(labelKey)}
            >
              <Select
                disabled={isSaving}
                onValueChange={(value) => handleChange(field, value)}
                value={brandValue || INHERIT_VALUE}
              >
                <SelectTrigger id={id} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={INHERIT_VALUE}>
                    {inheritedLabel
                      ? `${translateText('inherit')} (${inheritedLabel})`
                      : translateText('inherit')}
                  </SelectItem>
                  <TextModelSelectItems
                    options={options}
                    savedKey={brandValue ?? ''}
                  />
                </SelectContent>
              </Select>
            </SettingsRow>
            {retired ? (
              <RetiredModelAlert
                modelLabel={retired.label}
                onPick={() =>
                  setPick({
                    category,
                    field,
                    isBrandOverride: Boolean(brandValue),
                  })
                }
              />
            ) : null}
          </div>
        );
      })}
      <ModelBrowserModal
        hasError={catalog.hasError}
        isLoading={catalog.isLoading}
        isOpen={pick !== null}
        models={pick ? modelsFor(pick.category) : []}
        onClose={() => setPick(null)}
        onSelect={handleSelect}
        selectedKey={undefined}
      />
    </SettingsSection>
  );
}
