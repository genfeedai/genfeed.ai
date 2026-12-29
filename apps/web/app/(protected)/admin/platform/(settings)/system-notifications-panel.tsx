'use client';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type {
  DiscordTestChannel,
  ISystemNotificationDestination,
  ISystemNotificationDestinationInput,
  ISystemNotificationOverview,
} from '@genfeedai/contracts/interfaces';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { AdminSystemNotificationsService } from '@services/admin/system-notifications.service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { NotificationsService } from '@services/core/notifications.service';
import { useQueryClient } from '@tanstack/react-query';
import { ListRow } from '@ui/lists/list-row/ListRow';
import { Alert, AlertDescription } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@ui/primitives/dropdown-menu';
import Field from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Switch } from '@ui/primitives/switch';
import { MetaLine } from '@ui/typography/meta-line';
import { Ellipsis } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useNotifyOnLoadError } from '@/hooks/utils/use-notify-on-load-error/use-notify-on-load-error';
import PlatformSettingsGroup from './platform-settings-group';

const EVENTS = [
  'user.created',
  'user.deletion_requested',
  'subscription.created',
  'subscription.updated',
  'subscription.canceled',
  'subscription.payment_succeeded',
  'payment.failed',
  'credits.purchased',
];
const DISCORD_TEST_CHANNELS: readonly DiscordTestChannel[] = [
  'studio',
  'models',
  'users',
  'billing',
  'posts',
  'deployments',
];
const SYSTEM_NOTIFICATIONS_QUERY_KEY = ['admin', 'system-notifications'];
const EMPTY: ISystemNotificationDestinationInput = {
  label: '',
  provider: 'discord',
  address: '',
  isEnabled: true,
  eventTypes: ['user.created', 'user.deletion_requested'],
};

export default function SystemNotificationsPanel() {
  const t = useTranslations('pages.platformSettings.notifications');
  const getService = useAuthedService((token: string) =>
    AdminSystemNotificationsService.getInstance(token),
  );
  const alerts = NotificationsService.getInstance();
  const [draft, setDraft] =
    useState<ISystemNotificationDestinationInput>(EMPTY);
  const [editingId, setEditingId] = useState<string>();
  const [isBusy, setIsBusy] = useState(false);
  const queryClient = useQueryClient();
  // Cached: coming back to Platform settings paints the destinations and
  // deliveries at once while they refresh.
  const overviewQuery = useAuthedQuery({
    queryFn: (service, signal) => service.overview(signal),
    queryKey: SYSTEM_NOTIFICATIONS_QUERY_KEY,
    service: (token: string) =>
      AdminSystemNotificationsService.getInstance(token),
  });
  const overview = overviewQuery.data ?? null;
  const { errorUpdatedAt, isError, isLoading, refetch } = overviewQuery;
  const discordStatus = overview?.configuration.discord;
  const reload = () => {
    void refetch();
  };

  const loadFailedMessage = t('loadFailed');

  // One toast per failed read; a failed refresh keeps the cached overview.
  useNotifyOnLoadError({
    errorUpdatedAt,
    hasError: isError,
    notify: () => alerts.error(loadFailedMessage),
  });

  async function act(
    operation: (
      service: AdminSystemNotificationsService,
    ) => Promise<ISystemNotificationOverview>,
    message?: string,
  ): Promise<boolean> {
    setIsBusy(true);
    try {
      const next = await operation(await getService());
      // A read already in flight would land after this write and undo it.
      await queryClient.cancelQueries({
        queryKey: SYSTEM_NOTIFICATIONS_QUERY_KEY,
      });
      queryClient.setQueriesData<ISystemNotificationOverview>(
        { queryKey: SYSTEM_NOTIFICATIONS_QUERY_KEY },
        next,
      );
      if (message) alerts.success(message);
      return true;
    } catch (error) {
      alerts.error(getJsonApiErrorMessage(error, t('actionFailed')));
      return false;
    } finally {
      setIsBusy(false);
    }
  }
  function edit(destination: ISystemNotificationDestination) {
    setEditingId(destination.id);
    setDraft({
      label: destination.label,
      provider: destination.provider,
      isEnabled: destination.isEnabled,
      eventTypes: destination.eventTypes,
      address: destination.address ?? '',
    });
  }
  function reset() {
    setEditingId(undefined);
    setDraft(EMPTY);
  }
  const deliveryProblem =
    overview !== null &&
    !(
      overview.configuration.recordingEnabled &&
      overview.configuration.enabled &&
      overview.configuration.transportConfigured
    );

  return (
    <>
      <PlatformSettingsGroup title={t('title')} description={t('description')}>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">{t('loading')}</p>
        ) : !overview ? (
          <div>
            <Button type="button" onClick={reload}>
              {t('reload')}
            </Button>
          </div>
        ) : (
          <>
            <Alert variant={deliveryProblem ? 'warning' : 'info'}>
              <AlertDescription>
                {!overview.configuration.recordingEnabled
                  ? t('recordingDisabled')
                  : !overview.configuration.enabled
                    ? t('deliveryDisabled')
                    : !overview.configuration.transportConfigured
                      ? t('transportUnavailable')
                      : t('ready')}
              </AlertDescription>
            </Alert>
            {discordStatus && !discordStatus.isBotReady ? (
              <Alert variant="destructive">
                <AlertDescription>
                  {t('discordBotUnavailable')}
                </AlertDescription>
              </Alert>
            ) : null}
            {discordStatus && discordStatus.missingChannels.length > 0 ? (
              <Alert variant="destructive">
                <AlertDescription>
                  {t('discordChannelsMissing', {
                    channels: discordStatus.missingChannels.join(', '),
                  })}
                </AlertDescription>
              </Alert>
            ) : null}
            <Switch
              aria-label={t('deliveryEnabled')}
              label={t('deliveryEnabled')}
              isChecked={overview.configuration.enabled}
              isDisabled={isBusy}
              onCheckedChange={(isEnabled) =>
                void act((service) =>
                  service.configure(
                    isEnabled,
                    overview.configuration.eventTypes,
                  ),
                )
              }
            />
          </>
        )}
      </PlatformSettingsGroup>
      {overview ? (
        <>
          {discordStatus ? (
            <PlatformSettingsGroup
              title={t('discordChannelTests')}
              description={t('discordChannelTestsHelp')}
            >
              <div className="flex flex-wrap gap-2">
                {DISCORD_TEST_CHANNELS.map((channel) => (
                  <Button
                    key={channel}
                    type="button"
                    size={ButtonSize.SM}
                    variant={ButtonVariant.SECONDARY}
                    disabled={isBusy}
                    onClick={() =>
                      void act(
                        (service) => service.testDiscordChannel(channel),
                        t('discordChannelTestSent', {
                          channel: t(`discordChannels.${channel}`),
                        }),
                      )
                    }
                  >
                    {t('discordChannelTest', {
                      channel: t(`discordChannels.${channel}`),
                    })}
                  </Button>
                ))}
              </div>
            </PlatformSettingsGroup>
          ) : null}
          <PlatformSettingsGroup title={t('destinations')}>
            <div>
              {overview.destinations.map((destination) => (
                <ListRow
                  key={destination.id}
                  density="compact"
                  title={`${destination.label} · ${destination.provider}`}
                  description={`${destination.address ?? t('webhookSaved')} · ${destination.eventTypes.join(', ')}`}
                  trailing={
                    <div className="flex items-center gap-3">
                      <Switch
                        aria-label={`${destination.label} ${t('enabled')}`}
                        isChecked={destination.isEnabled}
                        isDisabled={isBusy}
                        onCheckedChange={(isEnabled) =>
                          void act((service) =>
                            service.save(
                              {
                                ...destination,
                                address: destination.address ?? undefined,
                                isEnabled,
                              },
                              destination.id,
                            ),
                          )
                        }
                      />
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            ariaLabel={t('destinationActions', {
                              label: destination.label,
                            })}
                            icon={<Ellipsis />}
                            isDisabled={isBusy}
                            size={ButtonSize.MICRO}
                            variant={ButtonVariant.GHOST}
                            withWrapper={false}
                          />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => edit(destination)}>
                            {t('edit')}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() =>
                              void act(
                                (service) => service.test(destination.id),
                                t('testSent'),
                              )
                            }
                          >
                            {t('test')}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() =>
                              void act(
                                (service) => service.remove(destination.id),
                                t('removed'),
                              ).then((isRemoved) => {
                                if (isRemoved && editingId === destination.id)
                                  reset();
                              })
                            }
                          >
                            {t('remove')}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  }
                />
              ))}
            </div>
          </PlatformSettingsGroup>
          <PlatformSettingsGroup
            title={editingId ? t('editDestination') : t('addDestination')}
          >
            <Form
              spacing="default"
              onSubmit={async (event) => {
                event.preventDefault();
                const data = {
                  ...draft,
                  address:
                    editingId &&
                    draft.provider === 'discord' &&
                    !draft.address?.trim()
                      ? undefined
                      : draft.address,
                };
                if (
                  await act(
                    (service) => service.save(data, editingId),
                    t('saved'),
                  )
                )
                  reset();
              }}
            >
              <Field label={t('label')} htmlFor="notification-label">
                <Input
                  id="notification-label"
                  value={draft.label}
                  required
                  maxLength={80}
                  disabled={isBusy}
                  onChange={(event) =>
                    setDraft({ ...draft, label: event.target.value })
                  }
                />
              </Field>
              <Field label={t('provider')} htmlFor="notification-provider">
                <Select
                  value={draft.provider}
                  disabled={isBusy || Boolean(editingId)}
                  onValueChange={(provider) => {
                    if (
                      provider === 'discord' ||
                      provider === 'telegram' ||
                      provider === 'email'
                    )
                      setDraft({ ...draft, provider, address: '' });
                  }}
                >
                  <SelectTrigger id="notification-provider">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="discord">
                      {t('providers.discord')}
                    </SelectItem>
                    <SelectItem value="telegram">
                      {t('providers.telegram')}
                    </SelectItem>
                    <SelectItem value="email">
                      {t('providers.email')}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field
                label={
                  draft.provider === 'discord'
                    ? t('webhookUrl')
                    : draft.provider === 'telegram'
                      ? t('chatId')
                      : t('email')
                }
                htmlFor="notification-address"
                helpText={
                  draft.provider === 'discord'
                    ? t(editingId ? 'preserveWebhook' : 'webhookHelp')
                    : draft.provider === 'telegram'
                      ? t('telegramHelp')
                      : undefined
                }
              >
                <Input
                  id="notification-address"
                  type={
                    draft.provider === 'discord'
                      ? 'password'
                      : draft.provider === 'email'
                        ? 'email'
                        : 'text'
                  }
                  value={draft.address ?? ''}
                  autoComplete="off"
                  required={!(editingId && draft.provider === 'discord')}
                  disabled={isBusy}
                  onChange={(event) =>
                    setDraft({ ...draft, address: event.target.value })
                  }
                />
              </Field>
              <Switch
                label={t('enabled')}
                isChecked={draft.isEnabled}
                isDisabled={isBusy}
                onCheckedChange={(isEnabled) =>
                  setDraft({ ...draft, isEnabled })
                }
              />
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-sm font-medium">
                  {t('events')}
                </legend>
                {EVENTS.map((type) => (
                  <Switch
                    key={type}
                    label={type}
                    isChecked={draft.eventTypes.includes(type)}
                    isDisabled={isBusy}
                    onCheckedChange={(isSelected) =>
                      setDraft({
                        ...draft,
                        eventTypes: isSelected
                          ? [...draft.eventTypes, type]
                          : draft.eventTypes.filter((event) => event !== type),
                      })
                    }
                  />
                ))}
              </fieldset>
              <div className="flex gap-2">
                <Button
                  type="submit"
                  disabled={isBusy || !draft.eventTypes.length}
                >
                  {t('save')}
                </Button>
                {editingId && (
                  <Button
                    type="button"
                    variant={ButtonVariant.SECONDARY}
                    disabled={isBusy}
                    onClick={reset}
                  >
                    {t('cancel')}
                  </Button>
                )}
              </div>
            </Form>
          </PlatformSettingsGroup>
          <PlatformSettingsGroup title={t('history')}>
            {!overview.deliveries.length ? (
              <p className="text-sm text-muted-foreground">{t('noHistory')}</p>
            ) : (
              <div>
                {overview.deliveries.map((delivery) => (
                  <ListRow
                    key={delivery.id}
                    density="compact"
                    title={`${delivery.type} · ${
                      delivery.destinationId === null
                        ? t('eventFailed')
                        : (overview.destinations.find(
                            (destination) =>
                              destination.id === delivery.destinationId,
                          )?.label ?? t('removedDestination'))
                    }`}
                    meta={
                      <MetaLine
                        isInline
                        items={[
                          delivery.occurredAt,
                          t('attempts', { count: delivery.attempts }),
                        ]}
                      />
                    }
                    trailing={
                      <div className="flex items-center gap-2">
                        <Badge
                          variant={
                            delivery.status === 'failed'
                              ? 'destructive'
                              : delivery.status === 'delivered'
                                ? 'success'
                                : 'secondary'
                          }
                        >
                          {delivery.status}
                        </Badge>
                        {(delivery.status === 'failed' ||
                          delivery.status === 'pending') && (
                          <Button
                            type="button"
                            size={ButtonSize.SM}
                            variant={ButtonVariant.SECONDARY}
                            disabled={isBusy}
                            onClick={() =>
                              void act(
                                (service) => service.retry(delivery.id),
                                t('retryScheduled'),
                              )
                            }
                          >
                            {t('retry')}
                          </Button>
                        )}
                      </div>
                    }
                  />
                ))}
              </div>
            )}
            <div>
              <Button
                type="button"
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
                disabled={isBusy}
                onClick={reload}
              >
                {t('reload')}
              </Button>
            </div>
          </PlatformSettingsGroup>
        </>
      ) : null}
    </>
  );
}
