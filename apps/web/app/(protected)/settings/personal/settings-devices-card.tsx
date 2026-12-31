'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import type { ISignedInDevice } from '@genfeedai/contracts/interfaces';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { SignedInDevicesService } from '@services/organization/signed-in-devices.service';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { getErrorStatus } from '@utils/error/json-api-status.util';
import {
  Globe,
  type LucideIcon,
  Monitor,
  Smartphone,
  SquareTerminal,
} from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { PERSONAL_SETTINGS_ANCHOR } from '@/config/personal-settings-anchor';
import SettingsPhoneSignInRow from './settings-phone-sign-in-row';

const QUERY_KEY = ['signed-in-devices'];
const OTHERS = 'others';
const createService = (token: string) =>
  SignedInDevicesService.getInstance(token);

const ICONS: Record<ISignedInDevice['kind'], LucideIcon> = {
  browser: Globe,
  desktop: Monitor,
  other: SquareTerminal,
  phone: Smartphone,
};

/**
 * Settings → Personal: everywhere this account is signed in, on the web, on a
 * computer or on a phone. Any other device can be signed out from here, and a
 * phone can be added. Signing out is confirmed where it was asked, because
 * settings already open in a modal.
 */
export default function SettingsDevicesCard() {
  const translate = useTranslations('pages.settings.profile.devices');
  const format = useFormatter();
  /** The device id, or `OTHERS`, that is waiting for a yes. */
  const [asking, setAsking] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const getService = useAuthedService(createService);
  const devices = useAuthedQuery({
    queryFn: (service, signal) => service.list(signal),
    queryKey: QUERY_KEY,
    service: createService,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: QUERY_KEY });
  const finish = () => {
    setAsking(null);
    return refresh();
  };
  const signOut = useMutation({
    mutationFn: async (id: string) => {
      try {
        await (await getService()).signOut(id);
      } catch (error) {
        // Signed out elsewhere in the meantime, which is what was asked for.
        if (getErrorStatus(error) !== 404) throw error;
      }
    },
    onSettled: finish,
  });
  const signOutOthers = useMutation({
    mutationFn: async () => (await getService()).signOutOthers(),
    onSettled: finish,
  });
  const isChanging = signOut.isPending || signOutOthers.isPending;
  const list = devices.data ?? [];
  const others = list.filter(({ isCurrent }) => !isCurrent);

  const formatDay = (date: string) =>
    format.dateTime(new Date(date), { dateStyle: 'medium' });

  const nameDevice = ({ browser, kind, name, os }: ISignedInDevice) => {
    if (name) return name;
    if (browser && os) return translate('browserOn', { browser, os });
    return browser ?? os ?? translate(`unnamed.${kind}`);
  };

  const describe = (device: ISignedInDevice) => {
    const signedIn = translate('signedIn', {
      date: formatDay(device.signedInAt),
    });
    return device.isCurrent
      ? `${translate(`kind.${device.kind}`)}. ${signedIn}.`
      : `${translate(`kind.${device.kind}`)}. ${signedIn}, ${translate(
          'lastUsed',
          { date: formatDay(device.lastUsedAt) },
        )}.`;
  };

  /**
   * The button that asks becomes Cancel in place, so it keeps the focus. The
   * second half of a double click never confirms, wherever it lands.
   */
  const renderSignOut = ({
    ariaLabel,
    label,
    onConfirm,
    target,
    variant,
  }: {
    ariaLabel: string;
    label: string;
    onConfirm: () => void;
    target: string;
    variant: ButtonVariant;
  }) => {
    const isAsking = asking === target;
    return (
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {isAsking ? (
          <Button
            ariaLabel={ariaLabel}
            isDisabled={isChanging}
            isLoading={isChanging}
            key="confirm"
            label={translate('signOut')}
            onClick={(event) => {
              if (event.detail < 2) onConfirm();
            }}
            variant={ButtonVariant.DESTRUCTIVE}
          />
        ) : null}
        <Button
          ariaLabel={isAsking ? undefined : ariaLabel}
          isDisabled={isChanging}
          key="ask"
          label={isAsking ? translate('cancel') : label}
          onClick={() => setAsking(isAsking ? null : target)}
          variant={isAsking ? ButtonVariant.SECONDARY : variant}
        />
      </div>
    );
  };

  const renderMessage = (target: string, question: string, text: ReactNode) => (
    <span aria-live="polite">
      {asking === target ? (
        <span className="text-foreground">{question}</span>
      ) : (
        text
      )}
    </span>
  );

  const renderDevice = (device: ISignedInDevice) => {
    const Icon = ICONS[device.kind];
    const name = nameDevice(device);
    const isTarget = signOut.variables === device.id;
    return (
      <SettingsRow
        badge={
          device.isCurrent ? <Badge>{translate('thisDevice')}</Badge> : null
        }
        description={renderMessage(
          device.id,
          translate(
            device.kind === 'desktop' ? 'confirmDesktop' : 'confirmDescription',
          ),
          describe(device),
        )}
        error={signOut.isError && isTarget ? translate('error') : undefined}
        key={device.id}
        label={
          <span className="flex items-center gap-2">
            <Icon aria-hidden className="size-4 shrink-0" />
            {asking === device.id ? translate('confirmTitle', { name }) : name}
          </span>
        }
      >
        {device.isCurrent
          ? null
          : renderSignOut({
              ariaLabel: translate('signOutLabel', { name }),
              label: translate('signOut'),
              onConfirm: () => signOut.mutate(device.id),
              target: device.id,
              variant: ButtonVariant.SECONDARY,
            })}
      </SettingsRow>
    );
  };

  return (
    <SettingsSection
      action={
        others.length > 1
          ? renderSignOut({
              ariaLabel: translate('signOutOthers'),
              label: translate('signOutOthers'),
              onConfirm: () => signOutOthers.mutate(),
              target: OTHERS,
              variant: ButtonVariant.DESTRUCTIVE,
            })
          : null
      }
      description={renderMessage(
        OTHERS,
        `${translate('confirmOthersTitle')} ${translate('confirmOthersDescription')}`,
        translate('description'),
      )}
      id={PERSONAL_SETTINGS_ANCHOR.DEVICES}
      title={translate('title')}
    >
      {signOutOthers.isError ? (
        <InlineMessage tone="error">{translate('othersError')}</InlineMessage>
      ) : null}
      {devices.isError ? (
        <SettingsRow label={translate('loadError')}>
          <Button
            isLoading={devices.isFetching}
            label={translate('retry')}
            onClick={() => void devices.refetch()}
            variant={ButtonVariant.SECONDARY}
          />
        </SettingsRow>
      ) : null}
      {list.map(renderDevice)}
      <SettingsPhoneSignInRow
        hasPhone={list.some(({ kind }) => kind === 'phone')}
        onSignedIn={refresh}
      />
    </SettingsSection>
  );
}
