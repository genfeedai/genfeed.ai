'use client';

import { ButtonVariant, formatPlatformLabel } from '@genfeedai/contracts';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { BotAccountLinksService } from '@services/organization/bot-account-links.service';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@ui/primitives/button';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import SettingsChatAppConnect from './settings-chat-app-connect';

/**
 * Settings → Personal: the chat accounts that may act as this person. Hidden
 * until a chat app is set up here or an account is connected.
 */
export default function SettingsChatAppsCard() {
  const translate = useTranslations('common.settings.profile.chatApps');
  const { userId } = useAuthIdentity();
  const queryClient = useQueryClient();
  const getService = useAuthedService((token: string) =>
    BotAccountLinksService.getInstance(token),
  );
  const queryKey = ['bot-account-links', userId];
  const overview = useQuery({
    enabled: Boolean(userId),
    queryFn: async ({ signal }) => (await getService()).list(signal),
    queryKey,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const unlink = useMutation({
    mutationFn: async (id: string) => (await getService()).unlink(id),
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

  const { links, startablePlatforms } = overview.data;
  const connectable = startablePlatforms.filter(
    (platform) => !links.some((link) => link.platform === platform),
  );
  if (links.length === 0 && connectable.length === 0) return null;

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
    </SettingsSection>
  );
}
