'use client';

import { ButtonVariant, formatPlatformLabel } from '@genfeedai/contracts';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { BotAccountLinksService } from '@services/organization/bot-account-links.service';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@ui/primitives/button';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { getErrorStatus } from '@utils/error/json-api-status.util';
import { useTranslations } from 'next-intl';
import SettingsChatAppConnect from './settings-chat-app-connect';

const QUERY_KEY = ['bot-account-links'];
const createService = (token: string) =>
  BotAccountLinksService.getInstance(token);

/**
 * Settings → Personal: the chat accounts that may act as this person in the
 * open workspace. Hidden until a chat app is set up here, or there is an
 * account to connect or disconnect.
 */
export default function SettingsChatAppsCard() {
  const translate = useTranslations('common.settings.profile.chatApps');
  const queryClient = useQueryClient();
  const getService = useAuthedService(createService);
  const overview = useAuthedQuery({
    queryFn: (service, signal) => service.list(signal),
    queryKey: QUERY_KEY,
    service: createService,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: QUERY_KEY });
  const unlink = useMutation({
    mutationFn: async (id: string) => (await getService()).unlink(id),
    onSuccess: refresh,
  });

  const connectX = useMutation({
    mutationFn: async (credentialId: string) =>
      (await getService()).connectXAccount(credentialId),
    onSuccess: refresh,
  });

  if (!overview.data) {
    return overview.isError ? (
      <SettingsSection title={translate('title')}>
        <SettingsRow
          description={translate('loadError')}
          label={translate('accounts')}
        >
          <Button
            isLoading={overview.isFetching}
            label={translate('tryAgain')}
            onClick={() => void overview.refetch()}
            variant={ButtonVariant.SECONDARY}
          />
        </SettingsRow>
      </SettingsSection>
    ) : null;
  }

  const { connectableAccounts, links, startablePlatforms } = overview.data;
  const connectable = startablePlatforms.filter(
    (platform) => !links.some((link) => link.platform === platform),
  );
  if (links.length + connectable.length + connectableAccounts.length === 0) {
    return null;
  }

  return (
    <SettingsSection
      description={translate('description')}
      title={translate('title')}
    >
      {links.map((link) => {
        const platform = formatPlatformLabel(link.platform) ?? link.platform;
        const isTarget = unlink.variables === link.id;
        return (
          <SettingsRow
            description={translate('connectedDescription', {
              organization: link.organizationLabel,
              platform,
            })}
            error={
              unlink.isError && isTarget
                ? translate('disconnectError')
                : undefined
            }
            key={link.id}
            label={link.remoteLabel ?? platform}
          >
            <Button
              ariaLabel={translate('disconnectAccount', {
                account: link.remoteLabel ?? platform,
              })}
              isDisabled={unlink.isPending && !isTarget}
              isLoading={unlink.isPending && isTarget}
              label={translate('disconnect')}
              onClick={() => unlink.mutate(link.id)}
              variant={ButtonVariant.SECONDARY}
            />
          </SettingsRow>
        );
      })}
      {connectable.map((platform) => (
        <SettingsChatAppConnect
          key={platform}
          onConnected={refresh}
          platform={platform}
        />
      ))}
      {connectableAccounts.map((account) => {
        const label =
          account.remoteLabel ??
          formatPlatformLabel(account.platform) ??
          account.platform;
        const isTarget = connectX.variables === account.id;
        const connectError =
          getErrorStatus(connectX.error) === 409
            ? translate('takenX')
            : translate('confirmError');
        return (
          <SettingsRow
            description={translate('connectXDescription', {
              organization: account.organizationLabel,
            })}
            error={connectX.isError && isTarget ? connectError : undefined}
            key={account.id}
            label={label}
          >
            <Button
              ariaLabel={translate('connectAccount', { account: label })}
              isDisabled={connectX.isPending && !isTarget}
              isLoading={connectX.isPending && isTarget}
              label={translate('connect')}
              onClick={() => connectX.mutate(account.id)}
              variant={ButtonVariant.SECONDARY}
            />
          </SettingsRow>
        );
      })}
    </SettingsSection>
  );
}
