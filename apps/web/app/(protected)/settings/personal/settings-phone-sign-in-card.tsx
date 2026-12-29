'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { PhoneSignInService } from '@services/organization/phone-sign-in.service';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { getErrorStatus } from '@utils/error/json-api-status.util';
import { useLocale, useTranslations } from 'next-intl';
import { QRCodeSVG } from 'qrcode.react';
import { PERSONAL_SETTINGS_ANCHOR } from '@/config/personal-settings-anchor';

const STATUS_POLL_MS = 2_000;

/** The code opens below the button, often past the edge of the window. */
const bringIntoView = (code: HTMLDivElement | null) =>
  code?.scrollIntoView?.({ block: 'nearest' });

/**
 * Settings → Personal: sign the phone app in by scanning a one-time code. The
 * phone that scans it shows a number, and nothing is signed in until the
 * person picks that number here.
 */
export default function SettingsPhoneSignInCard() {
  const translate = useTranslations('pages.settings.profile.phoneSignIn');
  const locale = useLocale();
  const { userId } = useAuthIdentity();
  const getService = useAuthedService((token: string) =>
    PhoneSignInService.getInstance(token),
  );

  const start = useMutation({
    gcTime: 0,
    mutationFn: async () => (await getService()).start(),
  });
  const requestId = start.data?.requestId ?? '';
  const status = useQuery({
    enabled: Boolean(requestId),
    gcTime: 0,
    queryFn: async ({ signal }) =>
      (await getService()).readStatus(requestId, signal),
    queryKey: ['phone-sign-in', userId, requestId],
    refetchInterval: ({ state }) =>
      state.data?.status === 'signedIn' || getErrorStatus(state.error) === 404
        ? false
        : STATUS_POLL_MS,
    retry: false,
  });
  const confirm = useMutation({
    mutationFn: async (number: number) =>
      (await getService()).confirm(requestId, number),
    onSettled: () => status.refetch(),
  });
  const withdraw = useMutation({
    mutationFn: async (id: string) => (await getService()).cancel(id),
  });

  const begin = () => {
    confirm.reset();
    start.mutate();
  };
  const close = () => {
    confirm.reset();
    start.reset();
  };
  // The code also ends by itself, so closing does not wait for the server.
  const cancel = () => {
    withdraw.mutate(requestId);
    close();
  };

  const confirmStatus = getErrorStatus(confirm.error);
  const hasEnded =
    getErrorStatus(status.error) === 404 ||
    confirmStatus === 403 ||
    confirmStatus === 404;

  const resolveError = () => {
    if (start.error) return translate('startError');
    if (confirmStatus === 403) return translate('wrongNumber');
    if (hasEnded) return translate('expired');
    return confirm.error ? translate('confirmError') : undefined;
  };

  const renderRow = () => {
    if (!start.data || hasEnded) {
      return (
        <SettingsRow
          description={translate('description')}
          error={resolveError()}
          label={translate('label')}
        >
          <Button
            isLoading={start.isPending}
            label={translate(hasEnded ? 'newCode' : 'show')}
            onClick={begin}
            variant={ButtonVariant.SECONDARY}
          />
        </SettingsRow>
      );
    }

    const device = status.data?.deviceName ?? '';
    if (status.data?.status === 'signedIn') {
      return (
        <SettingsRow
          description={translate('signedIn', { device })}
          label={translate('label')}
        >
          <Button
            label={translate('done')}
            onClick={close}
            variant={ButtonVariant.SECONDARY}
          />
        </SettingsRow>
      );
    }

    if (status.data?.status === 'approved') {
      return (
        <SettingsRow
          description={translate('approved', { device })}
          label={translate('label')}
        >
          <Button
            label={translate('cancel')}
            onClick={cancel}
            variant={ButtonVariant.GHOST}
          />
        </SettingsRow>
      );
    }

    if (status.data?.choices) {
      return (
        <SettingsRow
          description={translate('confirmDescription', { device })}
          error={resolveError()}
          isStacked
          label={translate('label')}
        >
          <fieldset
            aria-label={translate('choices')}
            className="flex flex-wrap items-center gap-2"
          >
            {status.data.choices.map((number) => (
              <Button
                isDisabled={confirm.isPending}
                isLoading={confirm.isPending && confirm.variables === number}
                key={number}
                label={String(number)}
                onClick={() => confirm.mutate(number)}
                variant={ButtonVariant.SECONDARY}
              />
            ))}
            <Button
              isDisabled={confirm.isPending}
              label={translate('cancel')}
              onClick={cancel}
              variant={ButtonVariant.GHOST}
            />
          </fieldset>
        </SettingsRow>
      );
    }

    return (
      <SettingsRow
        description={translate('scanDescription')}
        isStacked
        label={translate('label')}
      >
        <div
          className="ph-no-capture flex flex-col items-start gap-3"
          data-sentry-block=""
          ref={bringIntoView}
        >
          <QRCodeSVG
            marginSize={4}
            size={192}
            title={translate('qr')}
            value={start.data.url}
          />
          <InlineMessage tone="muted">
            {translate('waiting', {
              time: new Date(start.data.expiresAt).toLocaleTimeString(locale, {
                timeStyle: 'short',
              }),
            })}
          </InlineMessage>
          <Button
            label={translate('cancel')}
            onClick={cancel}
            variant={ButtonVariant.GHOST}
          />
        </div>
      </SettingsRow>
    );
  };

  return (
    <div className="scroll-mt-20" id={PERSONAL_SETTINGS_ANCHOR.PHONE_SIGN_IN}>
      <SettingsSection title={translate('title')}>
        {renderRow()}
      </SettingsSection>
    </div>
  );
}
