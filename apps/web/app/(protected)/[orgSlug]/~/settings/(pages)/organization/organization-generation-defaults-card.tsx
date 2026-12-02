import { useBrand } from '@contexts/user/brand-context/brand-context';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useElements } from '@hooks/data/elements/use-elements/use-elements';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { OrganizationsService } from '@services/organization/organizations.service';
import { Button } from '@ui/primitives/button';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import RetiredModelAlert from '@/components/models/RetiredModelAlert';
import { useRetiredModels } from '@/features/models/hooks/useRetiredModels';
import type {
  ExtendedOrganizationSettings,
  GenerationDefaultsState,
} from '@/features/settings/props/organization-generation-defaults-card.props';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';
import OrganizationGenerationDefaultsMediaSection from './organization-generation-defaults-media-section';
import OrganizationGenerationDefaultsTextSection from './organization-generation-defaults-text-section';

export default function OrganizationGenerationDefaultsCard() {
  const translate = useTranslations(
    'pages.organizationSettings.generationDefaults',
  );

  const notifications = NotificationsService.getInstance();
  const { organizationId } = useBrand();
  const { refresh, settings } = useOrganization();
  const settingsWithContentDefaults = settings as
    | (typeof settings & ExtendedOrganizationSettings)
    | undefined;
  const { imageModels, musicModels, videoModels } = useElements();
  const enabledModelIds = settingsWithContentDefaults?.enabledModelIds ?? [];
  const { getRetiredModel } = useRetiredModels();
  const getOrganizationsService = useAuthedService((token: string) =>
    OrganizationsService.getInstance(token),
  );

  const getDefaultsFromSettings = (): GenerationDefaultsState => ({
    defaultImageModel: settingsWithContentDefaults?.defaultImageModel ?? '',
    defaultImageToVideoModel:
      settingsWithContentDefaults?.defaultImageToVideoModel ?? '',
    defaultModel: settingsWithContentDefaults?.defaultModel ?? '',
    defaultModelReview: settingsWithContentDefaults?.defaultModelReview ?? '',
    defaultModelUpdate: settingsWithContentDefaults?.defaultModelUpdate ?? '',
    defaultMusicModel: settingsWithContentDefaults?.defaultMusicModel ?? '',
    defaultVideoModel: settingsWithContentDefaults?.defaultVideoModel ?? '',
  });
  const [defaults, setDefaults] = useState<GenerationDefaultsState>(
    getDefaultsFromSettings,
  );
  const [isSaving, setIsSaving] = useState(false);

  useResetOnChange(
    [
      settingsWithContentDefaults?.defaultModel,
      settingsWithContentDefaults?.defaultModelReview,
      settingsWithContentDefaults?.defaultModelUpdate,
      settingsWithContentDefaults?.defaultImageModel,
      settingsWithContentDefaults?.defaultImageToVideoModel,
      settingsWithContentDefaults?.defaultMusicModel,
      settingsWithContentDefaults?.defaultVideoModel,
    ],
    () => {
      setDefaults(getDefaultsFromSettings());
    },
  );

  const handleSave = useCallback(async () => {
    if (!organizationId) {
      notifications.error('Organization context is unavailable');
      return;
    }

    setIsSaving(true);

    try {
      const service = await getOrganizationsService();
      await service.patchSettings(organizationId, {
        defaultImageModel: defaults.defaultImageModel || null,
        defaultImageToVideoModel: defaults.defaultImageToVideoModel || null,
        defaultModel: defaults.defaultModel || null,
        defaultModelReview: defaults.defaultModelReview || null,
        defaultModelUpdate: defaults.defaultModelUpdate || null,
        defaultMusicModel: defaults.defaultMusicModel || null,
        defaultVideoModel: defaults.defaultVideoModel || null,
      });
      await refresh();
      notifications.success('Organization generation defaults saved');
    } catch (error) {
      logger.error('Failed to save organization generation defaults', error);
      notifications.error('Failed to save organization generation defaults');
    } finally {
      setIsSaving(false);
    }
  }, [
    defaults,
    getOrganizationsService,
    notifications,
    organizationId,
    refresh,
  ]);

  // Saved defaults that point at a retired model. The pickers below are where
  // the new model is chosen; the flag goes once the new choice is saved.
  const retiredDefaults = [
    ...new Set(
      [
        settingsWithContentDefaults?.defaultModel,
        settingsWithContentDefaults?.defaultModelReview,
        settingsWithContentDefaults?.defaultModelUpdate,
        settingsWithContentDefaults?.defaultImageModel,
        settingsWithContentDefaults?.defaultImageToVideoModel,
        settingsWithContentDefaults?.defaultMusicModel,
        settingsWithContentDefaults?.defaultVideoModel,
      ].flatMap((key) => {
        const retired = getRetiredModel(key);
        return retired ? [retired] : [];
      }),
    ),
  ];

  return (
    <SettingsSection title={translate('generationDefaults')}>
      <div className="flex flex-col gap-10">
        {retiredDefaults.map((model) => (
          <RetiredModelAlert key={model.key} modelLabel={model.label} />
        ))}

        <OrganizationGenerationDefaultsTextSection
          enabledModelIds={enabledModelIds}
          defaultModel={defaults.defaultModel}
          defaultModelReview={defaults.defaultModelReview}
          defaultModelUpdate={defaults.defaultModelUpdate}
          onDefaultModelChange={(value) =>
            setDefaults((current) => ({ ...current, defaultModel: value }))
          }
          onDefaultModelReviewChange={(value) =>
            setDefaults((current) => ({
              ...current,
              defaultModelReview: value,
            }))
          }
          onDefaultModelUpdateChange={(value) =>
            setDefaults((current) => ({
              ...current,
              defaultModelUpdate: value,
            }))
          }
        />

        <OrganizationGenerationDefaultsMediaSection
          imageModels={imageModels}
          videoModels={videoModels}
          musicModels={musicModels}
          defaultImageModel={defaults.defaultImageModel}
          defaultVideoModel={defaults.defaultVideoModel}
          defaultImageToVideoModel={defaults.defaultImageToVideoModel}
          defaultMusicModel={defaults.defaultMusicModel}
          onDefaultImageModelChange={(value) =>
            setDefaults((current) => ({
              ...current,
              defaultImageModel: value,
            }))
          }
          onDefaultVideoModelChange={(value) =>
            setDefaults((current) => ({
              ...current,
              defaultVideoModel: value,
            }))
          }
          onDefaultImageToVideoModelChange={(value) =>
            setDefaults((current) => ({
              ...current,
              defaultImageToVideoModel: value,
            }))
          }
          onDefaultMusicModelChange={(value) =>
            setDefaults((current) => ({
              ...current,
              defaultMusicModel: value,
            }))
          }
        />

        <p className="text-xs text-muted-foreground">
          {translate('brandLevelDefaultsCanOverride')}
        </p>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            onClick={() => {
              handleSave().catch((error) => {
                logger.error(
                  'Failed to save organization generation defaults',
                  error,
                );
              });
            }}
            isDisabled={isSaving}
            withWrapper={false}
          >
            {isSaving ? 'Saving...' : 'Save Generation Defaults'}
          </Button>
        </div>
      </div>
    </SettingsSection>
  );
}
