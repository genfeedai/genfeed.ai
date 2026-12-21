'use client';

import {
  ButtonVariant,
  CredentialPlatform,
  formatChatAppLabel,
} from '@genfeedai/contracts';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { BotAccountLinksService } from '@services/organization/bot-account-links.service';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import SettingsRow from '@ui/settings/SettingsRow';
import { getErrorStatus } from '@utils/error/json-api-status.util';
import { useLocale, useTranslations } from 'next-intl';
import { QRCodeSVG } from 'qrcode.react';
import type { SettingsChatAppConnectProps } from '@/features/settings/props/settings-chat-app-connect.props';

const STATUS_POLL_MS = 2_500;

/**
 * Connect one chat app: show a one-time code to scan or open, wait for the
 * chat account that answers it, then connect that account only on request.
 */
export default function SettingsChatAppConnect({
  onConnected,
  platform,
}: SettingsChatAppConnectProps) {
  const translate = useTranslations('common.settings.profile.chatApps');
  const locale = useLocale();
  const { userId } = useAuthIdentity();
  const label = formatChatAppLabel(platform) ?? platform;
  const getService = useAuthedService((token: string) =>
    BotAccountLinksService.getInstance(token),
  );

  const start = useMutation({
    mutationFn: async () => (await getService()).start(platform),
  });
  const link = start.data;
  const status = useQuery({
    enabled: Boolean(link),
    gcTime: 0,
    queryFn: async ({ signal }) =>
      (await getService()).readChallenge(link?.code ?? '', signal),
    queryKey: ['bot-account-link-challenge', userId, link?.code],
    refetchInterval: ({ state }) =>
      state.data?.sender || getErrorStatus(state.error) === 404
        ? false
        : STATUS_POLL_MS,
    retry: false,
  });
  const confirm = useMutation({
    mutationFn: async () => {
      if (link) await (await getService()).confirm(link.code);
    },
    onSuccess: async () => {
      await onConnected();
      start.reset();
    },
  });

  const account = status.data?.sender?.label;
  const hasExpired =
    getErrorStatus(status.error) === 404 ||
    getErrorStatus(confirm.error) === 404;

  const begin = () => {
    confirm.reset();
    start.mutate();
  };
  const cancel = () => {
    confirm.reset();
    start.reset();
  };

  const resolveError = () => {
    if (start.error) return translate('startError');
    if (hasExpired) return translate('expired');
    if (!confirm.error) return undefined;
    return getErrorStatus(confirm.error) === 409
      ? translate('taken')
      : translate('confirmError');
  };

  if (!link || hasExpired) {
    return (
      <SettingsRow
        description={translate('connectDescription')}
        error={resolveError()}
        label={label}
      >
        <Button
          isLoading={start.isPending}
          label={translate(hasExpired ? 'newCode' : 'connect')}
          onClick={begin}
          variant={ButtonVariant.SECONDARY}
        />
      </SettingsRow>
    );
  }

  if (account && status.data) {
    return (
      <SettingsRow
        description={translate('confirmDescription', {
          account,
          organization: status.data.organizationLabel,
        })}
        error={resolveError()}
        isStacked
        label={label}
      >
        <div className="flex items-center gap-2">
          <Button
            isLoading={confirm.isPending}
            label={translate('confirm')}
            onClick={() => confirm.mutate()}
          />
          <Button
            isDisabled={confirm.isPending}
            label={translate('cancel')}
            onClick={cancel}
            variant={ButtonVariant.GHOST}
          />
        </div>
      </SettingsRow>
    );
  }

  return (
    <SettingsRow
      description={translate(
        // Discord and Slack ask the person to approve Genfeed instead of
        // opening a chat.
        platform === CredentialPlatform.DISCORD ||
          platform === CredentialPlatform.SLACK
          ? 'approveDescription'
          : 'scanDescription',
        { platform: label },
      )}
      isStacked
      label={label}
    >
      <div
        className="ph-no-capture ph-mask flex flex-col items-start gap-3"
        data-sentry-mask=""
        ref={(element) => {
          if (!element) return;
          const timer = setTimeout(
            cancel,
            Date.parse(link.expiresAt) - Date.now(),
          );
          return () => clearTimeout(timer);
        }}
      >
        <QRCodeSVG
          marginSize={4}
          size={192}
          title={translate('qr', { platform: label })}
          value={link.url}
        />
        <InlineMessage tone="muted">
          {translate('waiting', {
            platform: label,
            time: new Date(link.expiresAt).toLocaleTimeString(locale, {
              timeStyle: 'short',
            }),
          })}
        </InlineMessage>
        <div className="flex items-center gap-2">
          <Button asChild variant={ButtonVariant.SECONDARY} withWrapper={false}>
            <a href={link.url} rel="noopener noreferrer" target="_blank">
              {translate('open', { platform: label })}
            </a>
          </Button>
          <Button
            label={translate('cancel')}
            onClick={cancel}
            variant={ButtonVariant.GHOST}
          />
        </div>
      </div>
    </SettingsRow>
  );
}
