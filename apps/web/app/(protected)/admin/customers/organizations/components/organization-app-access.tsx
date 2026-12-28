import {
  getReleaseFlagKey,
  isReleaseItemId,
  isReleaseItemVisible,
  ORGANIZATION_MODULE_IDS,
  ORGANIZATION_MODULES,
  type OrganizationModuleId,
  RELEASE_ITEM_IDS,
  type ReleaseItemId,
} from '@genfeedai/contracts/constants';
import SettingsSection from '@ui/settings/SettingsSection';
import SettingsToggleRow from '@ui/settings/SettingsToggleRow';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import type {
  OrganizationAppAccessProps,
  OrganizationAppAccessRow,
} from '@/features/admin/props/organization-app-access.props';
import { usePlatformFlags } from '@/lib/platform-flags/use-platform-flags';

const ANALYTICS_PAGE_PREFIX = 'analytics_';

/** Release items that are not an app of their own: Campaigns and the Analytics pages. */
const RELEASE_ONLY_ITEM_IDS = RELEASE_ITEM_IDS.filter(
  (itemId) => !(itemId in ORGANIZATION_MODULES),
);

/**
 * A customer's Settings, Apps: every app with one switch each. On means the
 * organization's members see the app: it is released for them (everyone, or
 * early access for this organization) and not hidden by the organization's own
 * Modules switch. Hiding only removes the app from their Store and rail; API
 * and MCP work keeps running.
 */
export default function OrganizationAppAccess({
  hasOrganizationBilling,
  isReleasePreviewEnabled,
  moduleOverrides,
  releasedItemIds,
  onChange,
}: OrganizationAppAccessProps) {
  const translate = useTranslations('pages.adminOrganizationReleases');
  const { flags, isReady } = usePlatformFlags();
  const [pendingId, setPendingId] = useState<string | null>(null);

  const audience = useMemo(
    () => ({
      hasOrganizationBilling,
      isReleasePreviewEnabled,
      releasedItemIds,
    }),
    [hasOrganizationBilling, isReleasePreviewEnabled, releasedItemIds],
  );
  const isReleased = useCallback(
    (itemId: ReleaseItemId): boolean =>
      isReleaseItemVisible(itemId, audience, flags),
    [audience, flags],
  );
  const isShown = useCallback(
    (moduleId: OrganizationModuleId): boolean =>
      moduleOverrides[moduleId] ??
      (!hasOrganizationBilling ||
        ORGANIZATION_MODULES[moduleId].isDefaultEnabled),
    [hasOrganizationBilling, moduleOverrides],
  );

  // Only what the switch cannot say: how the app was released. Release preview
  // opens every app, so there is nothing to add.
  const getReleaseDescription = useCallback(
    (itemId: ReleaseItemId): string | null => {
      if (!isReady || isReleasePreviewEnabled) return null;
      if (flags[getReleaseFlagKey(itemId)] === true) {
        return translate('releasedForEveryone');
      }
      return releasedItemIds.includes(itemId) ? translate('earlyAccess') : null;
    },
    [flags, isReady, isReleasePreviewEnabled, releasedItemIds, translate],
  );

  const rows = useMemo<OrganizationAppAccessRow[]>(() => {
    const appRows = ORGANIZATION_MODULE_IDS.map(
      (moduleId): OrganizationAppAccessRow => {
        const hasRelease = isReleaseItemId(moduleId);
        return {
          description: hasRelease ? getReleaseDescription(moduleId) : null,
          group: 'apps',
          id: moduleId,
          isLocked: false,
          isOn: isShown(moduleId) && (!hasRelease || isReleased(moduleId)),
          label: ORGANIZATION_MODULES[moduleId].label,
        };
      },
    );
    const releaseOnlyRows = RELEASE_ONLY_ITEM_IDS.map(
      (itemId): OrganizationAppAccessRow => ({
        description: getReleaseDescription(itemId),
        group: itemId.startsWith(ANALYTICS_PAGE_PREFIX)
          ? 'analyticsPages'
          : 'apps',
        id: itemId,
        isLocked: isReady && flags[getReleaseFlagKey(itemId)] === true,
        isOn: isReleased(itemId),
        label: translate(`items.${itemId}`),
      }),
    );
    return [...appRows, ...releaseOnlyRows];
  }, [flags, getReleaseDescription, isReady, isReleased, isShown, translate]);

  const handleToggle = useCallback(
    async (row: OrganizationAppAccessRow, isOn: boolean) => {
      const grant = (itemId: ReleaseItemId, isGranted: boolean) =>
        RELEASE_ITEM_IDS.filter((id) =>
          id === itemId ? isGranted : releasedItemIds.includes(id),
        );

      setPendingId(row.id);
      try {
        if (row.id in ORGANIZATION_MODULES) {
          const moduleId = row.id as OrganizationModuleId;
          await onChange({
            moduleOverrides: { ...moduleOverrides, [moduleId]: isOn },
            ...(isOn && isReleaseItemId(moduleId) && !isReleased(moduleId)
              ? { releasedItemIds: grant(moduleId, true) }
              : {}),
          });
        } else if (isReleaseItemId(row.id)) {
          await onChange({ releasedItemIds: grant(row.id, isOn) });
        }
      } finally {
        setPendingId(null);
      }
    },
    [isReleased, moduleOverrides, onChange, releasedItemIds],
  );

  const renderRows = (group: OrganizationAppAccessRow['group']) =>
    rows
      .filter((row) => row.group === group)
      .map((row) => (
        <SettingsToggleRow
          description={row.description}
          isChecked={row.isOn}
          isDisabled={pendingId !== null || row.isLocked}
          key={row.id}
          label={row.label}
          onCheckedChange={(isOn) => {
            void handleToggle(row, isOn);
          }}
        />
      ));

  return (
    <div className="flex flex-col gap-10" data-testid="organization-app-access">
      <SettingsSection columns={2} title={translate('appsTitle')}>
        {renderRows('apps')}
      </SettingsSection>
      <SettingsSection columns={2} title={translate('analyticsPagesGroup')}>
        {renderRows('analyticsPages')}
      </SettingsSection>
    </div>
  );
}
