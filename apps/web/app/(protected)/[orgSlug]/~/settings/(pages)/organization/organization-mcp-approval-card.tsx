'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { MemberRole } from '@genfeedai/contracts';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { logger } from '@services/core/logger.service';
import { OrganizationsService } from '@services/organization/organizations.service';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Switch } from '@ui/primitives/switch';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useOptionalModalOrganizationScope } from '@/components/shell/modal-organization-scope.context';
import MixedBadge from '@/features/settings/modal/MixedBadge';
import { resolveMultiOrgField } from '@/features/settings/modal/multi-org-settings.util';
import { useUserRole } from '@/hooks/auth/use-user-role/use-user-role';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';

/**
 * The organization half of "Require approval for MCP requests". The organization owns the
 * credit pool, so approvals stay off until an owner or admin turns them on, and a member's
 * own setting can only relax the organization's choice. The API enforces the same role on
 * the settings PATCH; this card only mirrors it.
 */
export default function OrganizationMcpApprovalCard() {
  const translate = useTranslations('common.settings.organizationMcpApproval');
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
  const role = useUserRole();
  const canManage =
    isAllOrganizations ||
    role === MemberRole.OWNER ||
    role === MemberRole.ADMIN;
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const isLoading = isAllOrganizations
    ? Boolean(modalScope?.isLoadingAllSettings)
    : isSingleLoading;
  const isAvailable = isAllOrganizations
    ? !isLoading && allSettings.length > 0
    : Boolean(organizationId && settings && !isLoading);
  const fieldState = isAllOrganizations
    ? resolveMultiOrgField(
        allSettings,
        (entry) => entry.isMcpApprovalRequired === true,
      )
    : null;
  const isMixed = fieldState?.kind === 'mixed';
  const isRequired = isAllOrganizations
    ? fieldState?.kind === 'uniform'
      ? fieldState.value
      : false
    : settings?.isMcpApprovalRequired === true;

  async function change(isEnabled: boolean) {
    if (!canManage || !isAvailable || isPending) return;
    if (isAllOrganizations && modalScope) {
      setIsPending(true);
      setError(null);
      setNotice(null);
      try {
        await modalScope.confirmMultiOrgWrite({
          execute: async (organization) => {
            const service = await getOrganizationsService();
            return service.patchSettings(organization.id, {
              isMcpApprovalRequired: isEnabled,
            });
          },
        });
      } finally {
        setIsPending(false);
      }
      return;
    }

    setIsPending(true);
    setError(null);
    setNotice(null);
    try {
      await updateSettings('isMcpApprovalRequired', isEnabled);
      setNotice(translate('saved'));
    } catch (failure: unknown) {
      logger.error('Failed to update MCP approval policy', failure);
      setError(translate('saveFailed'));
    } finally {
      setIsPending(false);
    }
  }

  return (
    <SettingsSection
      description={!canManage ? translate('adminOnly') : undefined}
      title={translate('title')}
    >
      <SettingsRow
        badge={
          isMixed ? (
            <MixedBadge testId="mixed-badge-isMcpApprovalRequired" />
          ) : null
        }
        description={
          <>
            {translate('switchDescription')}
            {!isRequired ? (
              <span className="mt-1 block">{translate('risk')}</span>
            ) : null}
          </>
        }
        label={translate('label')}
      >
        <Switch
          aria-label={translate('label')}
          data-agent-confirm={translate('confirm')}
          isChecked={isRequired}
          isDisabled={!canManage || !isAvailable || isPending}
          onCheckedChange={(isEnabled) => {
            void change(isEnabled);
          }}
        />
      </SettingsRow>
      {isLoading ? (
        <InlineMessage size="xs" tone="muted">
          {translate('loading')}
        </InlineMessage>
      ) : null}
      {isPending ? (
        <InlineMessage size="xs" tone="muted">
          {translate('saving')}
        </InlineMessage>
      ) : null}
      {error ? <InlineMessage tone="error">{error}</InlineMessage> : null}
      {notice ? <InlineMessage tone="muted">{notice}</InlineMessage> : null}
    </SettingsSection>
  );
}
