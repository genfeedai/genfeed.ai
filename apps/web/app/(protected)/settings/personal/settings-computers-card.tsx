'use client';

import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { ButtonVariant } from '@genfeedai/contracts';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { AgentDevicesService } from '@services/organization/agent-devices.service';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@ui/primitives/button';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { useFormatter, useTranslations } from 'next-intl';

const QUERY_KEY = ['agent-devices'];
const createService = (token: string) => AgentDevicesService.getInstance(token);

/**
 * Settings → Personal: the computers this person runs local agents on. From
 * here one can only be restricted; messages are turned on at the computer.
 * Hidden until there is a computer.
 */
export default function SettingsComputersCard() {
  const translate = useTranslations('pages.settings.profile.computers');
  const format = useFormatter();
  const { openConfirm } = useConfirmModal();
  const queryClient = useQueryClient();
  const getService = useAuthedService(createService);
  const computers = useAuthedQuery({
    queryFn: (service, signal) => service.list(signal),
    queryKey: QUERY_KEY,
    service: createService,
  });
  const change = useMutation({
    mutationFn: async ({
      action,
      id,
    }: {
      action: 'remove' | 'turnOffRemoteControl';
      id: string;
    }) => (await getService())[action](id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: QUERY_KEY }),
  });

  if (!computers.data?.length) return null;

  const formatDay = (date: string) =>
    format.dateTime(new Date(date), { dateStyle: 'medium' });

  return (
    <SettingsSection
      description={translate('description')}
      title={translate('title')}
    >
      {computers.data.map((computer) => {
        const { id, name } = computer;
        const isTarget = change.variables?.id === id;
        const isChanging = (action: string) =>
          change.isPending && isTarget && change.variables?.action === action;
        const seen = computer.isOnline
          ? translate('online')
          : translate('lastSeen', { date: formatDay(computer.lastSeenAt) });
        const added = translate('added', {
          date: formatDay(computer.createdAt),
        });
        return (
          <SettingsRow
            description={`${seen}, ${added}. ${translate(
              computer.isRemoteControlOn ? 'messagesOn' : 'messagesOff',
            )}`}
            error={change.isError && isTarget ? translate('error') : undefined}
            key={id}
            label={name}
          >
            <div className="flex flex-wrap justify-end gap-2">
              {computer.isRemoteControlOn ? (
                <Button
                  ariaLabel={translate('turnOffLabel', { name })}
                  isDisabled={change.isPending}
                  isLoading={isChanging('turnOffRemoteControl')}
                  label={translate('turnOff')}
                  onClick={() =>
                    change.mutate({ action: 'turnOffRemoteControl', id })
                  }
                  variant={ButtonVariant.SECONDARY}
                />
              ) : null}
              <Button
                ariaLabel={translate('removeLabel', { name })}
                isDisabled={change.isPending}
                isLoading={isChanging('remove')}
                label={translate('remove')}
                onClick={() =>
                  openConfirm({
                    cancelLabel: translate('cancel'),
                    confirmLabel: translate('remove'),
                    isError: true,
                    label: translate('confirmTitle', { name }),
                    message: translate('confirmDescription'),
                    onConfirm: () => change.mutate({ action: 'remove', id }),
                  })
                }
                variant={ButtonVariant.SECONDARY}
              />
            </div>
          </SettingsRow>
        );
      })}
    </SettingsSection>
  );
}
