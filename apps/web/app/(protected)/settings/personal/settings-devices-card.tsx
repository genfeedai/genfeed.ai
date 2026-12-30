'use client';

import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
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
import { PERSONAL_SETTINGS_ANCHOR } from '@/config/personal-settings-anchor';
import SettingsPhoneSignInRow from './settings-phone-sign-in-row';

const QUERY_KEY = ['signed-in-devices'];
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
 * phone can be added.
 */
export default function SettingsDevicesCard() {
  const translate = useTranslations('pages.settings.profile.devices');
  const format = useFormatter();
  const { openConfirm } = useConfirmModal();
  const queryClient = useQueryClient();
  const getService = useAuthedService(createService);
  const devices = useAuthedQuery({
    queryFn: (service, signal) => service.list(signal),
    queryKey: QUERY_KEY,
    service: createService,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: QUERY_KEY });
  const signOut = useMutation({
    mutationFn: async (id: string) => {
      try {
        await (await getService()).signOut(id);
      } catch (error) {
        // Signed out elsewhere in the meantime, which is what was asked for.
        if (getErrorStatus(error) !== 404) throw error;
      }
    },
    onSettled: refresh,
  });
  const signOutOthers = useMutation({
    mutationFn: async () => (await getService()).signOutOthers(),
    onSettled: refresh,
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

  const askSignOut = (device: ISignedInDevice, name: string) =>
    openConfirm({
      cancelLabel: translate('cancel'),
      confirmLabel: translate('signOut'),
      isError: true,
      label: translate('confirmTitle', { name }),
      message: translate(
        device.kind === 'desktop' ? 'confirmDesktop' : 'confirmDescription',
      ),
      onConfirm: () => signOut.mutate(device.id),
    });

  const askSignOutOthers = () =>
    openConfirm({
      cancelLabel: translate('cancel'),
      confirmLabel: translate('signOut'),
      isError: true,
      label: translate('confirmOthersTitle'),
      message: translate('confirmOthersDescription'),
      onConfirm: () => signOutOthers.mutate(),
    });

  const renderDevice = (device: ISignedInDevice) => {
    const Icon = ICONS[device.kind];
    const name = nameDevice(device);
    const isTarget = signOut.variables === device.id;
    return (
      <SettingsRow
        badge={
          device.isCurrent ? <Badge>{translate('thisDevice')}</Badge> : null
        }
        description={describe(device)}
        error={signOut.isError && isTarget ? translate('error') : undefined}
        key={device.id}
        label={
          <span className="flex items-center gap-2">
            <Icon aria-hidden className="size-4 shrink-0" />
            {name}
          </span>
        }
      >
        {device.isCurrent ? null : (
          <Button
            ariaLabel={translate('signOutLabel', { name })}
            isDisabled={isChanging}
            isLoading={signOut.isPending && isTarget}
            label={translate('signOut')}
            onClick={() => askSignOut(device, name)}
            variant={ButtonVariant.SECONDARY}
          />
        )}
      </SettingsRow>
    );
  };

  return (
    <SettingsSection
      action={
        others.length > 1 ? (
          <Button
            isDisabled={isChanging}
            isLoading={signOutOthers.isPending}
            label={translate('signOutOthers')}
            onClick={askSignOutOthers}
            variant={ButtonVariant.SECONDARY}
          />
        ) : null
      }
      description={translate('description')}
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
