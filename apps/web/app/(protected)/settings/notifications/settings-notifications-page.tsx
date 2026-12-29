'use client';

// biome-ignore assist/source/organizeImports: React and external packages precede package imports and path aliases.
import Loading from '@ui/loading/default/Loading';
import { useCallback, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';
import SettingSwitch from '@/components/ui/setting-switch';
import { PERSONAL_SETTINGS_ANCHOR } from '@/config/personal-settings-anchor';
import { useAuthUser } from '@hooks/auth/use-auth-user/use-auth-user';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { UsersService } from '@services/organization/users.service';
import { useQueryClient } from '@tanstack/react-query';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import SettingsSection from '@ui/settings/SettingsSection';

import ProductEmailPreferences from './product-email-preferences';

const WORKFLOW_EMAIL_KEY = ['users', 'email-preferences', 'workflow'] as const;
const AGENT_EMAIL_KEY = ['users', 'email-preferences', 'agent'] as const;

export default function SettingsNotificationsPage() {
  const translate = useTranslations('pages.settings.profile');
  const translateCommon = useTranslations('common');
  const { isLoaded } = useAuthUser();
  const { settings } = useOrganization();
  const notifications = NotificationsService.getInstance();
  const getUsersService = useAuthedService((token: string) =>
    UsersService.getInstance(token),
  );

  const queryClient = useQueryClient();
  // One flag per switch: a save in flight locks only its own switch, so a
  // person or an agent can change the others without waiting for it.
  const [isSavingWorkflow, setIsSavingWorkflow] = useState(false);
  const [isSavingAgent, setIsSavingAgent] = useState(false);

  // Each preference is cached: coming back to Notifications shows the saved
  // values at once while they refresh, and the toggles show a skeleton, never
  // "off", until the first read lands.
  const workflowPreferenceQuery = useAuthedQuery({
    queryFn: async (service, signal) => {
      try {
        const preference =
          await service.findWorkflowEmailNotificationPreference(signal);
        return preference.isEnabled;
      } catch (error) {
        if (!signal.aborted) {
          logger.error('Failed to load workflow email preference', error);
        }
        throw error;
      }
    },
    queryKey: WORKFLOW_EMAIL_KEY,
    service: (token: string) => UsersService.getInstance(token),
  });
  const agentPreferenceQuery = useAuthedQuery({
    queryFn: async (service, signal) => {
      try {
        const preference =
          await service.findAgentEmailNotificationPreference(signal);
        return preference.isEnabled;
      } catch (error) {
        if (!signal.aborted) {
          logger.error('Failed to load agent email preference', error);
        }
        throw error;
      }
    },
    queryKey: AGENT_EMAIL_KEY,
    service: (token: string) => UsersService.getInstance(token),
  });
  const isWorkflowNotificationsEmail = workflowPreferenceQuery.data;
  const isAgentNotificationsEmail = agentPreferenceQuery.data;
  const { refetch: refetchWorkflowPreference } = workflowPreferenceQuery;
  const { refetch: refetchAgentPreference } = agentPreferenceQuery;

  const setCachedPreference = useCallback(
    (queryKey: readonly string[], isEnabled: boolean | undefined) => {
      queryClient.setQueriesData<boolean>({ queryKey }, isEnabled);
    },
    [queryClient],
  );

  const handleWorkflowEmailPreferenceChange = useCallback(
    async (isEnabled: boolean) => {
      const previousValue = isWorkflowNotificationsEmail;
      setCachedPreference(WORKFLOW_EMAIL_KEY, isEnabled);
      setIsSavingWorkflow(true);
      try {
        const service = await getUsersService();
        const preference =
          await service.patchWorkflowEmailNotificationPreference(isEnabled);
        setCachedPreference(WORKFLOW_EMAIL_KEY, preference.isEnabled);
      } catch (error: unknown) {
        logger.error('Failed to update workflow email preference', error);
        setCachedPreference(WORKFLOW_EMAIL_KEY, previousValue);
        notifications.error(translate('workflowEmail.saveError'));
      } finally {
        setIsSavingWorkflow(false);
      }
    },
    [
      getUsersService,
      isWorkflowNotificationsEmail,
      notifications,
      setCachedPreference,
      translate,
    ],
  );

  const handleAgentEmailPreferenceChange = useCallback(
    async (isEnabled: boolean) => {
      const previousValue = isAgentNotificationsEmail;
      setCachedPreference(AGENT_EMAIL_KEY, isEnabled);
      setIsSavingAgent(true);
      try {
        const service = await getUsersService();
        const preference =
          await service.patchAgentEmailNotificationPreference(isEnabled);
        setCachedPreference(AGENT_EMAIL_KEY, preference.isEnabled);
      } catch (error: unknown) {
        logger.error('Failed to update agent email preference', error);
        setCachedPreference(AGENT_EMAIL_KEY, previousValue);
        notifications.error(translate('agentEmail.saveError'));
      } finally {
        setIsSavingAgent(false);
      }
    },
    [
      getUsersService,
      isAgentNotificationsEmail,
      notifications,
      setCachedPreference,
      translate,
    ],
  );

  if (!isLoaded) {
    return <Loading className="min-h-form" layout="block" tone="primary" />;
  }

  return (
    <SettingsSection
      id={PERSONAL_SETTINGS_ANCHOR.EMAIL_NOTIFICATIONS}
      title={translate('workflowEmail.cardTitle')}
    >
      <div className="flex flex-col gap-5">
        {settings?.isNotificationsEmailEnabled === false ? (
          <Alert variant="warning">{translate('organizationEmailOff')}</Alert>
        ) : null}
        <SettingSwitch
          label={translate('workflowEmail.label')}
          description={translate('workflowEmail.description')}
          isChecked={isWorkflowNotificationsEmail ?? false}
          isDisabled={
            isSavingWorkflow || isWorkflowNotificationsEmail === undefined
          }
          isLoading={workflowPreferenceQuery.isPending}
          onCheckedChange={(isEnabled) =>
            void handleWorkflowEmailPreferenceChange(isEnabled)
          }
        />
        {workflowPreferenceQuery.isError ? (
          <Alert variant="warning">
            <div className="flex items-center justify-between gap-3">
              <span>{translate('workflowEmail.loadError')}</span>
              <Button
                label={translateCommon('actions.retry')}
                onClick={() => void refetchWorkflowPreference()}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
              />
            </div>
          </Alert>
        ) : null}
        <SettingSwitch
          label={translate('agentEmail.label')}
          description={translate('agentEmail.description')}
          isChecked={isAgentNotificationsEmail ?? false}
          isDisabled={isSavingAgent || isAgentNotificationsEmail === undefined}
          isLoading={agentPreferenceQuery.isPending}
          onCheckedChange={(isEnabled) =>
            void handleAgentEmailPreferenceChange(isEnabled)
          }
        />
        {agentPreferenceQuery.isError ? (
          <Alert variant="warning">
            <div className="flex items-center justify-between gap-3">
              <span>{translate('agentEmail.loadError')}</span>
              <Button
                label={translateCommon('actions.retry')}
                onClick={() => void refetchAgentPreference()}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
              />
            </div>
          </Alert>
        ) : null}
        <ProductEmailPreferences />
      </div>
    </SettingsSection>
  );
}
