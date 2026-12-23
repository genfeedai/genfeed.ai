'use client';

import type {
  IDesktopRemoteControlState,
  IGenfeedDesktopBridge,
} from '@genfeedai/contracts/desktop';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import { useCallback, useSyncExternalStore } from 'react';
import SettingSwitch from '@/components/ui/setting-switch';
import { getDesktopBridge } from '@/lib/desktop/runtime';

const QUERY_KEY = ['desktop', 'remote-control'] as const;

type RemoteControlBridge = NonNullable<
  IGenfeedDesktopBridge['agentRemoteControl']
>;

function DesktopRemoteControlSettingsContent({
  bridge,
}: {
  readonly bridge: RemoteControlBridge;
}) {
  const translate = useTranslations('pages.desktopSettings.remoteControl');
  const queryClient = useQueryClient();
  const keep = (state: IDesktopRemoteControlState) =>
    queryClient.setQueryData(QUERY_KEY, state);
  const state = useQuery({
    queryFn: () => bridge.getState(),
    queryKey: QUERY_KEY,
  });
  // Desktop asks at the computer first, so the answer decides what is shown.
  const change = useMutation({
    mutationFn: (isOn: boolean) => bridge.setOn(isOn),
    onError: (error: unknown) => {
      logger.error('Failed to change remote control', error);
      NotificationsService.getInstance().error(translate('saveError'));
    },
    onSuccess: keep,
  });

  // Another client can turn it off while this page is open.
  const isOn = useSyncExternalStore(
    useCallback(
      (notify: () => void) =>
        bridge.onStateChanged((next) => {
          queryClient.setQueryData(QUERY_KEY, next);
          notify();
        }),
      [bridge, queryClient],
    ),
    () =>
      queryClient.getQueryData<IDesktopRemoteControlState>(QUERY_KEY)?.isOn ??
      false,
    () => false,
  );

  return (
    <SettingsSection title={translate('title')}>
      <SettingSwitch
        description={translate('description')}
        isChecked={isOn}
        isDisabled={change.isPending || !state.data}
        isLoading={state.isPending}
        label={translate('label')}
        onCheckedChange={(isOn) => change.mutate(isOn)}
      />
    </SettingsSection>
  );
}

/** Lets the member's other clients send messages here (off by default). */
export default function DesktopRemoteControlSettings() {
  const bridge = getDesktopBridge()?.agentRemoteControl;
  return bridge ? (
    <DesktopRemoteControlSettingsContent bridge={bridge} />
  ) : null;
}
