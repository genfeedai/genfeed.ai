import { ModalEnum } from '@genfeedai/contracts';
import type { IOrganizationSetting } from '@genfeedai/contracts/interfaces';
import { openModal } from '@helpers/ui/modal/modal.helper';
import type { TableAction, TableColumn } from '@props/ui/display/table.props';
import { EditSettingModal } from '@protected/customers/organizations/components/edit-setting-modal';
import { useOrganizationSettings } from '@protected/customers/organizations/hooks/use-organization-settings';
import Table from '@ui/display/table/Table';
import TableGroupHeading from '@ui/display/table/TableGroupHeading';
import { EmptyState } from '@ui/primitives/empty-state';
import { Pencil } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import type {
  OrganizationSettingsTableProps,
  SelectedSetting,
  SettingGroup,
  SettingGroupDefinition,
  SettingTableRow,
} from '@/features/admin/props/organization-settings.props';

const SETTING_GROUPS: SettingGroupDefinition[] = [
  {
    id: 'features',
    settings: [
      { key: 'isGenerateVideosEnabled', type: 'boolean' },
      { key: 'isGenerateArticlesEnabled', type: 'boolean' },
      { key: 'isGenerateImagesEnabled', type: 'boolean' },
      { key: 'isGenerateMusicEnabled', type: 'boolean' },
      { key: 'isAutoEvaluateEnabled', type: 'boolean' },
    ],
  },
  {
    id: 'limits',
    settings: [
      { key: 'seatsLimit', type: 'number' },
      { key: 'brandsLimit', type: 'number' },
    ],
  },
  {
    id: 'notifications',
    settings: [
      { key: 'isNotificationsEmailEnabled', type: 'boolean' },
      { key: 'isNotificationsDiscordEnabled', type: 'boolean' },
      { key: 'isNotificationsTelegramEnabled', type: 'boolean' },
    ],
  },
  {
    id: 'integrations',
    settings: [
      { key: 'isWhitelabelEnabled', type: 'boolean' },
      { key: 'isVoiceControlEnabled', type: 'boolean' },
      { key: 'isWebhookEnabled', type: 'boolean' },
      { key: 'webhookEndpoint', type: 'string' },
      { key: 'webhookSecret', type: 'secret' },
    ],
  },
  {
    id: 'verification',
    settings: [
      { key: 'isVerifyScriptEnabled', type: 'boolean' },
      { key: 'isVerifyIngredientEnabled', type: 'boolean' },
      { key: 'isVerifyVideoEnabled', type: 'boolean' },
    ],
  },
  {
    id: 'content',
    settings: [{ key: 'isWatermarkEnabled', type: 'boolean' }],
  },
  {
    id: 'configuration',
    settings: [
      { key: 'timezone', type: 'string' },
      { key: 'enabledModelIds', type: 'array' },
    ],
  },
];

export function OrganizationSettingsTable({
  settings,
  isLoading,
  organizationId,
  onUpdate,
}: OrganizationSettingsTableProps) {
  const translate = useTranslations('pages.adminOrganizationReleases');
  const { updateSettings } = useOrganizationSettings(organizationId);
  const formatValue = useCallback(
    (value: unknown, type: SettingTableRow['type']): string => {
      if (value === null || value === undefined) {
        return translate('settingsTable.notSet');
      }

      switch (type) {
        case 'boolean':
          return translate(value ? 'settingsTable.yes' : 'settingsTable.no');
        case 'secret':
          return translate(
            value ? 'settingsTable.secretSet' : 'settingsTable.notSet',
          );
        case 'array': {
          const count = (value as unknown[]).length;
          return count === 0
            ? translate('settingsTable.none')
            : translate('settingsTable.items', { count });
        }
        default:
          return String(value);
      }
    },
    [translate],
  );
  const columns = useMemo<TableColumn<SettingTableRow>[]>(
    () => [
      { header: translate('settingsTable.column.setting'), key: 'label' },
      {
        className: 'font-mono text-sm',
        header: translate('settingsTable.column.value'),
        key: 'value',
        render: (row) => formatValue(row.value, row.type),
      },
    ],
    [formatValue, translate],
  );
  const resolveGroup = useCallback(
    (group: SettingGroupDefinition): SettingGroup => ({
      label: translate(`settingsTable.groups.${group.id}`),
      settings: group.settings.map((setting) => ({
        ...setting,
        label: translate(`settingsTable.settings.${setting.key}`),
      })),
    }),
    [translate],
  );
  // Releases sit right after Features, so the order matches the admin's flow.
  const settingGroups = useMemo<SettingGroup[]>(
    () => [
      resolveGroup(SETTING_GROUPS[0]),
      {
        label: translate('title'),
        settings: [
          {
            key: 'isReleasePreviewEnabled',
            label: translate('previewLabel'),
            type: 'boolean',
          },
        ],
      },
      ...SETTING_GROUPS.slice(1).map(resolveGroup),
    ],
    [resolveGroup, translate],
  );
  const [selectedSetting, setSelectedSetting] =
    useState<SelectedSetting | null>(null);

  const handleEdit = useCallback((setting: SelectedSetting) => {
    setSelectedSetting(setting);
  }, []);

  const handleUpdate = useCallback(
    async (key: string, value: unknown) => {
      try {
        await updateSettings({ [key]: value } as Partial<IOrganizationSetting>);
        setSelectedSetting(null);
        onUpdate();
      } catch {
        // Errors handled by hook
      }
    },
    [updateSettings, onUpdate],
  );

  const handleSave = useCallback(
    async (value: unknown) => {
      if (!selectedSetting) {
        return;
      }
      await handleUpdate(selectedSetting.key, value);
    },
    [selectedSetting, handleUpdate],
  );

  const handleCancel = useCallback(() => {
    setSelectedSetting(null);
  }, []);

  // use-effect-audit: ignore timer outside React
  useEffect(() => {
    if (selectedSetting) {
      const timer = window.setTimeout(
        () => openModal(ModalEnum.EDIT_SETTING),
        0,
      );
      return () => window.clearTimeout(timer);
    }

    return undefined;
  }, [selectedSetting]);

  const rows = useMemo<SettingTableRow[]>(
    () =>
      settings
        ? settingGroups.flatMap((group) =>
            group.settings.map((setting) => ({
              group: group.label,
              key: setting.key,
              label: setting.label,
              type: setting.type,
              value:
                setting.type === 'secret'
                  ? settings.hasWebhookSecret
                  : settings[setting.key],
            })),
          )
        : [],
    [settingGroups, settings],
  );

  const actions = useMemo<TableAction<SettingTableRow>[]>(
    () => [
      {
        ariaLabel: (row) =>
          translate('settingsTable.editSetting', { label: row.label }),
        icon: <Pencil className="size-3.5" />,
        onClick: (row) =>
          handleEdit({
            key: row.key,
            label: row.label,
            type: row.type,
            value: row.type === 'secret' ? '' : row.value,
          }),
        tooltip: translate('settingsTable.edit'),
        tooltipPosition: 'left',
      },
    ],
    [handleEdit, translate],
  );

  if (!isLoading && !settings) {
    return (
      <EmptyState surface="card" title={translate('settingsTable.empty')} />
    );
  }

  return (
    <>
      <WorkspaceSurface
        title={translate('settingsTitle')}
        tone="muted"
        flush
        data-testid="organization-settings-surface"
      >
        <Table<SettingTableRow>
          actions={actions}
          ariaLabel={translate('settingsTable.ariaLabel')}
          columns={columns}
          framed={false}
          hideHeader
          getGroupHeading={(row) => ({
            content: <TableGroupHeading>{row.group}</TableGroupHeading>,
            key: row.group,
          })}
          getRowKey={(row) => String(row.key)}
          isLoading={isLoading}
          items={rows}
        />
      </WorkspaceSurface>
      {selectedSetting && (
        <EditSettingModal
          label={selectedSetting.label}
          value={selectedSetting.value}
          type={selectedSetting.type}
          onSave={handleSave}
          onCancel={handleCancel}
        />
      )}
    </>
  );
}
