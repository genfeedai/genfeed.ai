import { useBrand } from '@contexts/user/brand-context/brand-context';
import { isVoiceSpeechModel } from '@genfeedai/contracts/constants';
import type { IOrganizationSetting } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useElements } from '@hooks/data/elements/use-elements/use-elements';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { OrganizationsService } from '@services/organization/organizations.service';
import { Button } from '@ui/primitives/button';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import RetiredModelAlert from '@/components/models/RetiredModelAlert';
import { useOptionalModalOrganizationScope } from '@/components/shell/modal-organization-scope.context';
import { useEnabledTextModelOptions } from '@/features/models/hooks/useEnabledTextModelOptions';
import { useRetiredModels } from '@/features/models/hooks/useRetiredModels';
import { useCanManageOrganization } from '@/features/settings/access/use-can-manage-organization';
import { UnsavedChanges } from '@/features/settings/components/UnsavedChanges';
import { resolveMultiOrgField } from '@/features/settings/modal/multi-org-settings.util';
import {
  type ExtendedOrganizationSettings,
  type GenerationDefaultsState,
  MEDIA_DEFAULT_FIELDS,
  TEXT_DEFAULT_FIELDS,
} from '@/features/settings/props/organization-generation-defaults-card.props';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';
import OrganizationGenerationDefaultsMediaSection from './organization-generation-defaults-media-section';
import OrganizationGenerationDefaultsTextSection from './organization-generation-defaults-text-section';

const GENERATION_DEFAULT_KEYS: ReadonlyArray<keyof GenerationDefaultsState> = [
  ...TEXT_DEFAULT_FIELDS,
  ...MEDIA_DEFAULT_FIELDS,
];

function readGenerationField(
  entry: IOrganizationSetting,
  key: keyof GenerationDefaultsState,
): string {
  const extended = entry as IOrganizationSetting & ExtendedOrganizationSettings;
  return extended[key] ?? '';
}

export default function OrganizationGenerationDefaultsCard() {
  const translate = useTranslations(
    'pages.organizationSettings.generationDefaults',
  );

  const translateSettings = useTranslations('common.settings');
  const canManage = useCanManageOrganization();
  const notifications = NotificationsService.getInstance();
  const { organizationId } = useBrand();
  const { refresh, settings } = useOrganization();
  const modalScope = useOptionalModalOrganizationScope();
  const isAllOrganizations = Boolean(modalScope?.isAllOrganizations);
  const allSettings = modalScope?.fulfilledSettings ?? [];
  const settingsWithContentDefaults = settings as
    | (typeof settings & ExtendedOrganizationSettings)
    | undefined;
  const {
    imageEditModels,
    imageModels,
    musicModels,
    videoModels,
    voiceModels,
  } = useElements();
  const mediaModels = {
    defaultImageEditModel: imageEditModels,
    defaultImageModel: imageModels,
    defaultImageToVideoModel: videoModels,
    defaultMusicModel: musicModels,
    defaultVideoModel: videoModels,
    defaultVoiceModel: voiceModels.filter(({ key }) => isVoiceSpeechModel(key)),
  };
  const enabledModelIds = useMemo(() => {
    if (!isAllOrganizations) {
      return settingsWithContentDefaults?.enabledModelIds ?? [];
    }
    const merged = new Set<string>();
    for (const entry of allSettings) {
      for (const id of entry.enabledModelIds ?? []) {
        merged.add(id);
      }
    }
    return [...merged];
  }, [
    allSettings,
    isAllOrganizations,
    settingsWithContentDefaults?.enabledModelIds,
  ]);
  const textModelOptions = useEnabledTextModelOptions(enabledModelIds);
  const { getRetiredModel } = useRetiredModels();
  const getOrganizationsService = useAuthedService((token: string) =>
    OrganizationsService.getInstance(token),
  );

  const multiOrgStates = useMemo(() => {
    if (!isAllOrganizations) {
      return null;
    }
    return Object.fromEntries(
      GENERATION_DEFAULT_KEYS.map((key) => [
        key,
        resolveMultiOrgField(allSettings, (entry) =>
          readGenerationField(entry, key),
        ),
      ]),
    ) as Record<
      keyof GenerationDefaultsState,
      ReturnType<typeof resolveMultiOrgField<string>>
    >;
  }, [allSettings, isAllOrganizations]);

  const getDefaultsFromSettings = (): GenerationDefaultsState =>
    Object.fromEntries(
      GENERATION_DEFAULT_KEYS.map((key) => {
        const state = multiOrgStates?.[key];
        if (state) {
          return [key, state.kind === 'uniform' ? state.value : ''];
        }
        return [key, settingsWithContentDefaults?.[key] ?? ''];
      }),
    ) as GenerationDefaultsState;
  const [defaults, setDefaults] = useState<GenerationDefaultsState>(
    getDefaultsFromSettings,
  );
  const [dirtyFields, setDirtyFields] = useState<
    Set<keyof GenerationDefaultsState>
  >(() => new Set());
  const [isSaving, setIsSaving] = useState(false);

  const multiOrgResetKey = isAllOrganizations
    ? allSettings
        .map((entry) =>
          GENERATION_DEFAULT_KEYS.map((key) =>
            readGenerationField(entry, key),
          ).join('|'),
        )
        .join(';')
    : null;

  useResetOnChange(
    [
      isAllOrganizations,
      multiOrgResetKey,
      ...GENERATION_DEFAULT_KEYS.map(
        (key) => settingsWithContentDefaults?.[key],
      ),
    ],
    () => {
      setDefaults(getDefaultsFromSettings());
      setDirtyFields(new Set());
    },
  );

  const updateField = useCallback(
    (key: keyof GenerationDefaultsState, value: string) => {
      setDefaults((current) => ({ ...current, [key]: value }));
      setDirtyFields((current) => {
        const next = new Set(current);
        next.add(key);
        return next;
      });
    },
    [],
  );

  const mixedFields = useMemo(() => {
    const result = new Set<keyof GenerationDefaultsState>();
    if (!isAllOrganizations || !multiOrgStates) {
      return result;
    }
    for (const key of GENERATION_DEFAULT_KEYS) {
      if (multiOrgStates[key].kind === 'mixed' && !dirtyFields.has(key)) {
        result.add(key);
      }
    }
    return result;
  }, [dirtyFields, isAllOrganizations, multiOrgStates]);

  const handleSave = useCallback(async () => {
    if (isAllOrganizations && modalScope) {
      const payload: Partial<IOrganizationSetting> = {};
      for (const key of GENERATION_DEFAULT_KEYS) {
        if (!mixedFields.has(key)) {
          (payload as Record<string, string | null>)[key] =
            defaults[key] || null;
        }
      }
      if (Object.keys(payload).length === 0) {
        return;
      }

      setIsSaving(true);
      try {
        const outcome = await modalScope.confirmMultiOrgWrite({
          execute: async (organization) => {
            const service = await getOrganizationsService();
            return service.patchSettings(organization.id, payload);
          },
        });
        if (!outcome.cancelled && outcome.succeeded.length > 0) {
          setDirtyFields(new Set());
        }
      } finally {
        setIsSaving(false);
      }
      return;
    }

    if (!organizationId) {
      notifications.error('Organization context is unavailable');
      return;
    }

    setIsSaving(true);

    try {
      const service = await getOrganizationsService();
      await service.patchSettings(
        organizationId,
        Object.fromEntries(
          GENERATION_DEFAULT_KEYS.map((key) => [key, defaults[key] || null]),
        ) as Partial<IOrganizationSetting>,
      );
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
    isAllOrganizations,
    mixedFields,
    modalScope,
    notifications,
    organizationId,
    refresh,
  ]);

  // Saved defaults that point at a retired model. The pickers below are where
  // the new model is chosen; the flag goes once the new choice is saved.
  const retiredDefaults = [
    ...new Set(
      GENERATION_DEFAULT_KEYS.flatMap((key) => {
        const retired = getRetiredModel(settingsWithContentDefaults?.[key]);
        return retired ? [retired] : [];
      }),
    ),
  ];

  const textMixedFields = useMemo(
    () => new Set(TEXT_DEFAULT_FIELDS.filter((key) => mixedFields.has(key))),
    [mixedFields],
  );
  const mediaMixedFields = useMemo(
    () => new Set(MEDIA_DEFAULT_FIELDS.filter((key) => mixedFields.has(key))),
    [mixedFields],
  );

  return (
    <SettingsSection
      description={canManage ? undefined : translateSettings('adminOnly')}
      title={translate('generationDefaults')}
    >
      <div className="flex flex-col gap-10">
        <UnsavedChanges isDirty={dirtyFields.size > 0} />
        {isAllOrganizations
          ? null
          : retiredDefaults.map((model) => (
              <RetiredModelAlert key={model.key} modelLabel={model.label} />
            ))}

        <OrganizationGenerationDefaultsTextSection
          textModelOptions={textModelOptions}
          values={defaults}
          isReadOnly={!canManage}
          mixedFields={textMixedFields}
          onChange={updateField}
        />

        <OrganizationGenerationDefaultsMediaSection
          models={mediaModels}
          values={defaults}
          isReadOnly={!canManage}
          mixedFields={mediaMixedFields}
          onChange={updateField}
        />

        <p className="text-xs text-muted-foreground">
          {translate('brandLevelDefaultsCanOverride')}
        </p>

        {canManage ? (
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
        ) : null}
      </div>
    </SettingsSection>
  );
}
