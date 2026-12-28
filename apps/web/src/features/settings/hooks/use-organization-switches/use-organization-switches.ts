import { useBrand } from '@contexts/user/brand-context/brand-context';
import type { IOrganizationSetting } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { logger } from '@services/core/logger.service';
import { OrganizationsService } from '@services/organization/organizations.service';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useOptionalModalOrganizationScope } from '@/components/shell/modal-organization-scope.context';
import { useCanManageOrganization } from '@/features/settings/access/use-can-manage-organization';
import { resolveMultiOrgField } from '@/features/settings/modal/multi-org-settings.util';
import type {
  OrganizationSwitchKey,
  OrganizationSwitchStatus,
} from '@/features/settings/props/organization-switches.props';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';

/**
 * The on/off settings an owner or admin decides for the organization, or for
 * every organization in the modal's scope. The API enforces the same role on
 * the settings PATCH; `canManage` only keeps a switch from being offered.
 */
export function useOrganizationSwitches() {
  const translate = useTranslations('pages.settings.organizationSwitches');
  const { organizationId } = useBrand();
  const {
    isLoading: isSingleLoading,
    settings,
    updateSettings,
  } = useOrganization();
  const modalScope = useOptionalModalOrganizationScope();
  const isAllOrganizations = Boolean(modalScope?.isAllOrganizations);
  const allSettings = modalScope?.fulfilledSettings ?? [];
  const getOrganizationsService = useAuthedService((token: string) =>
    OrganizationsService.getInstance(token),
  );
  const canManage = useCanManageOrganization();
  const [isPending, setIsPending] = useState(false);
  const [outcome, setOutcome] = useState<OrganizationSwitchStatus | null>(null);

  const isLoading = isAllOrganizations
    ? Boolean(modalScope?.isLoadingAllSettings)
    : isSingleLoading;
  const isAvailable = isAllOrganizations
    ? !isLoading && allSettings.length > 0
    : Boolean(organizationId && settings && !isLoading);

  function read(key: OrganizationSwitchKey): {
    isMixed: boolean;
    isOn: boolean;
  } {
    if (!isAllOrganizations) {
      return { isMixed: false, isOn: settings?.[key] === true };
    }
    const field = resolveMultiOrgField(
      allSettings,
      (entry) => entry[key] === true,
    );
    return {
      isMixed: field.kind === 'mixed',
      isOn: field.kind === 'uniform' && field.value,
    };
  }

  async function change(key: OrganizationSwitchKey, isOn: boolean) {
    if (!canManage || !isAvailable || isPending) return;
    setIsPending(true);
    setOutcome(null);
    try {
      if (isAllOrganizations && modalScope) {
        await modalScope.confirmMultiOrgWrite({
          execute: async (organization) => {
            const service = await getOrganizationsService();
            const patch: Partial<IOrganizationSetting> = { [key]: isOn };
            return service.patchSettings(organization.id, patch);
          },
        });
        return;
      }
      await updateSettings(key, isOn);
      setOutcome({ text: translate('saved'), tone: 'muted' });
    } catch (failure: unknown) {
      logger.error('Failed to update an organization switch', failure);
      setOutcome({ text: translate('saveFailed'), tone: 'error' });
    } finally {
      setIsPending(false);
    }
  }

  let status = outcome;
  if (isLoading) status = { text: translate('loading'), tone: 'muted' };
  else if (isPending) status = { text: translate('saving'), tone: 'muted' };

  return {
    canManage,
    change,
    hasAnyOn: (key: OrganizationSwitchKey) =>
      isAllOrganizations
        ? allSettings.some((entry) => entry[key] === true)
        : settings?.[key] === true,
    isDisabled: !canManage || !isAvailable || isPending,
    isPending,
    read,
    status,
  };
}
