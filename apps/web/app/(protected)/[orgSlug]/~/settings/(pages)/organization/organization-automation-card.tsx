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
import type {
  AutomationSettingField,
  AutomationSettingKey,
} from '@/features/settings/props/organization-automation-card.props';
import { useUserRole } from '@/hooks/auth/use-user-role/use-user-role';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';

const AUTOMATION_SETTING_FIELDS: AutomationSettingField[] = [
  { key: 'isBreakoutResponsesEnabled', messageKey: 'breakoutResponses' },
  { key: 'isBreakoutAutoPublishEnabled', messageKey: 'breakoutAutoPublish' },
  { key: 'isBreakoutRepurposeDraftsEnabled', messageKey: 'breakoutDrafts' },
  { key: 'isBrandVisionChecksEnabled', messageKey: 'brandVision' },
];

/**
 * The organization's opt-ins for paid and automatic work (#6526, #6727, #13088): breakout
 * responses, breakout auto-publish, breakout drafts and brand vision checks. All four are
 * off until an owner or admin turns them on. The API enforces the same role on the settings
 * PATCH; this card only mirrors it so a member sees the state without being offered a switch
 * they cannot use.
 */
export default function OrganizationAutomationCard() {
  const translate = useTranslations('common.settings.organizationAutomation');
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
  const [pending, setPending] = useState<AutomationSettingKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const isLoading = isAllOrganizations
    ? Boolean(modalScope?.isLoadingAllSettings)
    : isSingleLoading;
  const isAvailable = isAllOrganizations
    ? !isLoading && allSettings.length > 0
    : Boolean(organizationId && settings && !isLoading);
  const isResponsesEnabled = isAllOrganizations
    ? allSettings.some((entry) => entry.isBreakoutResponsesEnabled === true)
    : settings?.isBreakoutResponsesEnabled === true;

  async function change(key: AutomationSettingKey, isEnabled: boolean) {
    if (!canManage || !isAvailable || pending) return;
    if (isAllOrganizations && modalScope) {
      setPending(key);
      setError(null);
      setNotice(null);
      try {
        await modalScope.confirmMultiOrgWrite({
          execute: async (organization) => {
            const service = await getOrganizationsService();
            return service.patchSettings(organization.id, {
              [key]: isEnabled,
            });
          },
        });
      } finally {
        setPending(null);
      }
      return;
    }

    setPending(key);
    setError(null);
    setNotice(null);
    try {
      await updateSettings(key, isEnabled);
      setNotice(translate('saved'));
    } catch (failure: unknown) {
      logger.error(
        'Failed to update organization automation settings',
        failure,
      );
      setError(translate('saveFailed'));
    } finally {
      setPending(null);
    }
  }

  return (
    <SettingsSection
      description={!canManage ? translate('adminOnly') : undefined}
      title={translate('title')}
    >
      <div aria-busy={Boolean(pending)} className="flex flex-col gap-5">
        {AUTOMATION_SETTING_FIELDS.map((field) => {
          const label = translate(`${field.messageKey}.label`);
          const isAutoPublishWaiting =
            field.key === 'isBreakoutAutoPublishEnabled' && !isResponsesEnabled;
          const fieldState = isAllOrganizations
            ? resolveMultiOrgField(
                allSettings,
                (entry) => entry[field.key] === true,
              )
            : null;
          const isMixed = fieldState?.kind === 'mixed';
          const isChecked = isAllOrganizations
            ? fieldState?.kind === 'uniform'
              ? fieldState.value
              : false
            : settings?.[field.key] === true;
          return (
            <SettingsRow
              badge={
                isMixed ? (
                  <MixedBadge testId={`mixed-badge-${field.key}`} />
                ) : null
              }
              description={
                <>
                  {translate(`${field.messageKey}.description`)}
                  {isAutoPublishWaiting ? (
                    <span className="mt-1 block">
                      {translate('breakoutAutoPublish.requiresResponses')}
                    </span>
                  ) : null}
                  {field.key === 'isBrandVisionChecksEnabled' ? (
                    <span className="mt-1 block">
                      {translate('brandVision.cost')}
                    </span>
                  ) : null}
                </>
              }
              key={field.key}
              label={label}
            >
              <Switch
                aria-label={label}
                data-agent-confirm={translate(`${field.messageKey}.confirm`)}
                isChecked={isChecked}
                isDisabled={
                  !canManage ||
                  !isAvailable ||
                  Boolean(pending) ||
                  isAutoPublishWaiting
                }
                onCheckedChange={(isEnabled) => {
                  void change(field.key, isEnabled);
                }}
              />
            </SettingsRow>
          );
        })}
      </div>
      {isLoading ? (
        <InlineMessage size="xs" tone="muted">
          {translate('loading')}
        </InlineMessage>
      ) : null}
      {pending ? (
        <InlineMessage size="xs" tone="muted">
          {translate('saving')}
        </InlineMessage>
      ) : null}
      {error ? <InlineMessage tone="error">{error}</InlineMessage> : null}
      {notice ? <InlineMessage tone="muted">{notice}</InlineMessage> : null}
    </SettingsSection>
  );
}
