'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { IAgentWakeTarget } from '@genfeedai/contracts/interfaces';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { AgentWakeService } from '@services/organization/agent-wake.service';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Input } from '@ui/primitives/input';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { Send } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';

type WakeAction = 'disconnect' | 'save' | 'test';

/**
 * Connects the signed-in member's own agent, so Genfeed can wake it when a
 * chat it started moves on or something waits for the member. The link and key
 * are write-only: once saved, only the host comes back.
 */
export default function AgentWakeSection() {
  const translate = useTranslations('pages.connectors.agentWake');
  const { isReady, organizationId } = useBrand();
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [running, setRunning] = useState<WakeAction | null>(null);
  const targetQuery = useAuthedQuery<AgentWakeService, IAgentWakeTarget | null>(
    {
      enabled: Boolean(organizationId) && isReady,
      queryFn: (service, signal) => service.find(signal),
      queryKey: ['agent-wake-target', organizationId],
      service: (token: string) => AgentWakeService.getInstance(token),
    },
  );
  const getService = useAuthedService(
    useCallback((token: string) => AgentWakeService.getInstance(token), []),
  );
  const target = targetQuery.data ?? null;

  const run = async (
    action: WakeAction,
    perform: (service: AgentWakeService) => Promise<void>,
  ) => {
    setRunning(action);
    const notifications = NotificationsService.getInstance();
    try {
      await perform(await getService());
      notifications.success(translate(`done.${action}`));
    } catch (error: unknown) {
      logger.error(`Agent wake ${action} failed`, error);
      notifications.error(translate(`failed.${action}`));
    } finally {
      // A test records its outcome either way, so the status is read again.
      await targetQuery.refetch();
      setRunning(null);
    }
  };

  const save = () =>
    run('save', async (service) => {
      await service.save({ key: key.trim(), url: url.trim() });
      setUrl('');
      setKey('');
    });

  return (
    <SettingsSection
      description={translate('description')}
      title={translate('title')}
    >
      {target ? (
        <SettingsRow
          badge={
            <Badge variant={target.lastError ? 'destructive' : 'success'}>
              {translate(target.lastError ? 'notReached' : 'connected')}
            </Badge>
          }
          error={target.lastError ?? undefined}
          label={target.host}
        >
          <div className="flex flex-wrap gap-2">
            <Button
              icon={<Send />}
              isDisabled={running !== null}
              isLoading={running === 'test'}
              label={translate('sendTest')}
              onClick={() => run('test', (service) => service.test())}
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
            />
            <Button
              isDisabled={running !== null}
              isLoading={running === 'disconnect'}
              label={translate('disconnect')}
              onClick={() => run('disconnect', (service) => service.remove())}
              size={ButtonSize.SM}
              variant={ButtonVariant.GHOST}
            />
          </div>
        </SettingsRow>
      ) : null}
      <SettingsRow
        description={translate('linkHelp')}
        htmlFor="agent-wake-url"
        label={translate('link')}
      >
        <Input
          autoComplete="off"
          id="agent-wake-url"
          onChange={(event) => setUrl(event.target.value)}
          placeholder={translate('linkPlaceholder')}
          type="url"
          value={url}
        />
      </SettingsRow>
      <SettingsRow
        description={translate('keyHelp')}
        htmlFor="agent-wake-key"
        label={translate('key')}
      >
        <Input
          autoComplete="new-password"
          id="agent-wake-key"
          onChange={(event) => setKey(event.target.value)}
          type="password"
          value={key}
        />
      </SettingsRow>
      <div className="flex justify-end">
        <Button
          isDisabled={
            targetQuery.isPending ||
            running !== null ||
            !url.trim() ||
            !key.trim()
          }
          isLoading={running === 'save'}
          label={translate(target ? 'replace' : 'connect')}
          onClick={save}
          size={ButtonSize.SM}
        />
      </div>
    </SettingsSection>
  );
}
