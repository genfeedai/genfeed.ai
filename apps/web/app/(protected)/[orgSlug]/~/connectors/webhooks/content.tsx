'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { webhookSettingsSchema } from '@genfeedai/client/schemas/integrations/webhook.schema';
import { useRoutedOrganization } from '@genfeedai/contexts/user/organization-context/organization-context';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { OrganizationWebhookEventType } from '@genfeedai/contracts/api-types/contracts';
import type {
  IOrganizationSetting,
  IWebhookDeliveryStatus,
} from '@genfeedai/contracts/interfaces';
import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { OrganizationsService } from '@services/organization/organizations.service';
import { useQueryClient } from '@tanstack/react-query';
import AppTable from '@ui/display/table/Table';
import TableDateCell from '@ui/display/table/TableDateCell';
import { Badge } from '@ui/primitives/badge';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import { Input } from '@ui/primitives/input';
import { Switch } from '@ui/primitives/switch';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { Text } from '@ui/typography/text';
import { Pencil, Send } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ConnectorsModalTrail } from '@/features/connectors/modal/connectors-modal-trail.context';
import type {
  WebhookFormState,
  WebhookRow,
} from '@/features/settings/props/webhooks-content.props';

const EVENT_LABELS: Record<OrganizationWebhookEventType, string> = {
  'generation.completed': 'Generation completed',
  'generation.failed': 'Generation failed',
  'release.failed': 'Release failed',
  'release.partially_published': 'Release partially published',
  'release.published': 'Release published',
  'target.failed': 'Target failed',
  'target.published': 'Target published',
  'workflow.execution.completed': 'Workflow execution completed',
  'workflow.execution.failed': 'Workflow execution failed',
};

/** The edit page groups the events by what they are about. */
const WEBHOOK_EVENT_GROUPS: {
  key: 'releases' | 'targets' | 'generations' | 'workflows';
  events: OrganizationWebhookEventType[];
}[] = [
  {
    events: [
      'release.published',
      'release.partially_published',
      'release.failed',
    ],
    key: 'releases',
  },
  { events: ['target.published', 'target.failed'], key: 'targets' },
  { events: ['generation.completed', 'generation.failed'], key: 'generations' },
  {
    events: ['workflow.execution.completed', 'workflow.execution.failed'],
    key: 'workflows',
  },
];

/** Inside its group an event needs only its outcome ("Failed"). */
const EVENT_NAME_KEYS: Record<
  OrganizationWebhookEventType,
  'published' | 'partiallyPublished' | 'failed' | 'completed'
> = {
  'generation.completed': 'completed',
  'generation.failed': 'failed',
  'release.failed': 'failed',
  'release.partially_published': 'partiallyPublished',
  'release.published': 'published',
  'target.failed': 'failed',
  'target.published': 'published',
  'workflow.execution.completed': 'completed',
  'workflow.execution.failed': 'failed',
};

type EndpointState = 'on' | 'off' | 'notSetUp';

const ENDPOINT_STATE_VARIANT: Record<EndpointState, 'success' | 'secondary'> = {
  notSetUp: 'secondary',
  off: 'secondary',
  on: 'success',
};

function getEndpointState(
  settings: IOrganizationSetting | null,
): EndpointState {
  if (!settings?.webhookEndpoint) {
    return 'notSetUp';
  }
  return settings.isWebhookEnabled ? 'on' : 'off';
}

const initialForm: WebhookFormState = {
  isWebhookEnabled: false,
  webhookEndpoint: '',
  webhookEventTypes: [],
  webhookSecret: '',
};

function toForm(settings: IOrganizationSetting | null): WebhookFormState {
  if (!settings) {
    return initialForm;
  }

  return {
    isWebhookEnabled: Boolean(settings.isWebhookEnabled),
    webhookEndpoint: settings.webhookEndpoint ?? '',
    webhookEventTypes: settings.webhookEventTypes ?? [],
    webhookSecret: '',
  };
}

function isSameForm(a: WebhookFormState, b: WebhookFormState): boolean {
  return (
    a.isWebhookEnabled === b.isWebhookEnabled &&
    a.webhookEndpoint === b.webhookEndpoint &&
    a.webhookSecret === b.webhookSecret &&
    a.webhookEventTypes.join('\n') === b.webhookEventTypes.join('\n')
  );
}

function webhookSettingsQueryKey(organizationId: string) {
  return ['organization-webhooks', organizationId] as const;
}

function formatDate(value?: string | Date | null): string {
  return formatShortDate(value) || 'Never';
}

function formatHttpStatus(status?: IWebhookDeliveryStatus | null): string {
  if (!status) {
    return 'None';
  }

  if (typeof status.statusCode === 'number') {
    return String(status.statusCode);
  }

  return status.status === 'queued' ? 'Pending' : 'None';
}

/**
 * Webhooks: one endpoint per organization, as a table (an endpoint is a
 * record). Its row opens the edit page in place: the endpoint, the events
 * grouped by what they are about, then Send test and Save.
 */
export default function SettingsWebhooksPage() {
  const translate = useTranslations('pages.connectors.webhooks');

  const { organizationId, isReady } = useBrand();
  const { organizations } = useRoutedOrganization();
  const [isEditing, setIsEditing] = useState(false);
  const queryClient = useQueryClient();
  // The settings read through React Query, so coming back to the page paints
  // the cached endpoint at once and refreshes it in the background.
  const settingsQuery = useAuthedQuery<
    OrganizationsService,
    IOrganizationSetting
  >({
    enabled: Boolean(organizationId) && isReady,
    queryFn: (service) => service.getSettings(organizationId),
    queryKey: webhookSettingsQueryKey(organizationId),
    service: (token: string) => OrganizationsService.getInstance(token),
  });
  const settings = settingsQuery.data ?? null;
  const isLoading = settingsQuery.isPending;
  const { error: loadError } = settingsQuery;

  const [form, setForm] = useState<WebhookFormState>(() => toForm(settings));
  // The settings the form was last seeded from. Fresh settings re-seed the
  // form while it is untouched, so a background refresh never wipes what the
  // user is typing; another organization always re-seeds it.
  const [formSource, setFormSource] = useState({ organizationId, settings });
  if (
    formSource.settings !== settings ||
    formSource.organizationId !== organizationId
  ) {
    setFormSource({ organizationId, settings });
    if (
      formSource.organizationId !== organizationId ||
      isSameForm(form, toForm(formSource.settings))
    ) {
      setForm(toForm(settings));
    }
  }

  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const getOrganizationsService = useAuthedService(
    useCallback((token: string) => OrganizationsService.getInstance(token), []),
  );

  const deliveryStatus = settings?.webhookDeliveryStatus ?? null;
  // The API rejects a test with 400 "Webhook endpoint is not configured" unless
  // a webhook endpoint is saved AND enabled. Gate the Test button on the SAVED
  // settings (not the unsaved form) so users configure + save before testing.
  const isWebhookConfigured = Boolean(
    settings?.isWebhookEnabled && settings?.webhookEndpoint,
  );
  const selectedEvents = useMemo(
    () => new Set(form.webhookEventTypes),
    [form.webhookEventTypes],
  );

  // use-effect-audit: ignore reports a load failure to the logger and notifications
  useEffect(() => {
    if (!loadError) {
      return;
    }
    logger.error('Failed to load webhook settings', loadError);
    NotificationsService.getInstance().error('Failed to load webhook settings');
  }, [loadError]);

  const toggleEvent = useCallback((event: OrganizationWebhookEventType) => {
    setForm((current) => {
      const eventSet = new Set(current.webhookEventTypes);
      if (eventSet.has(event)) {
        eventSet.delete(event);
      } else {
        eventSet.add(event);
      }

      return {
        ...current,
        webhookEventTypes: [...eventSet],
      };
    });
  }, []);

  const saveSettings = useCallback(async () => {
    if (!organizationId) {
      return;
    }

    const parsed = webhookSettingsSchema.safeParse({
      isWebhookEnabled: form.isWebhookEnabled,
      webhookEndpoint: form.webhookEndpoint,
      webhookEventTypes: form.webhookEventTypes,
    });

    if (!parsed.success) {
      NotificationsService.getInstance().error(
        parsed.error.issues[0]?.message ?? 'Webhook settings are invalid',
      );
      return;
    }

    setIsSaving(true);

    try {
      const service = (await getOrganizationsService()) as OrganizationsService;
      const payload: Partial<IOrganizationSetting> = {
        isWebhookEnabled: form.isWebhookEnabled,
        webhookEndpoint: form.webhookEndpoint.trim() || undefined,
        webhookEventTypes: form.webhookEventTypes,
      };
      const secret = form.webhookSecret.trim();

      if (secret) {
        payload.webhookSecret = secret;
      }

      const nextSettings = await service.patchSettings(organizationId, payload);
      queryClient.setQueriesData<IOrganizationSetting>(
        { queryKey: webhookSettingsQueryKey(organizationId) },
        nextSettings,
      );
      // The saved settings become the form, which also clears the secret.
      setForm(toForm(nextSettings));
      setIsEditing(false);
      NotificationsService.getInstance().success('Webhook settings saved');
    } catch (error) {
      logger.error('Failed to save webhook settings', error);
      NotificationsService.getInstance().error(
        'Failed to save webhook settings',
      );
    } finally {
      setIsSaving(false);
    }
  }, [form, getOrganizationsService, organizationId, queryClient]);

  const testDelivery = useCallback(async () => {
    if (!organizationId) {
      return;
    }

    setIsTesting(true);

    try {
      const service = (await getOrganizationsService()) as OrganizationsService;
      const status = await service.testWebhookDelivery(organizationId, {
        event: form.webhookEventTypes[0],
      });
      queryClient.setQueriesData<IOrganizationSetting>(
        { queryKey: webhookSettingsQueryKey(organizationId) },
        (current) =>
          current
            ? {
                ...current,
                webhookDeliveryStatus: status,
              }
            : current,
      );
      NotificationsService.getInstance().success('Webhook test queued');
    } catch (error) {
      logger.error('Failed to test webhook delivery', error);
      const responseData =
        error && typeof error === 'object' && 'response' in error
          ? (
              error as {
                response?: {
                  data?: {
                    message?: string;
                    errors?: Array<{ detail?: string }>;
                  };
                };
              }
            ).response?.data
          : undefined;
      const message =
        responseData?.errors?.[0]?.detail ??
        responseData?.message ??
        'Failed to queue webhook test';
      NotificationsService.getInstance().error(message);
    } finally {
      setIsTesting(false);
    }
  }, [
    form.webhookEventTypes,
    getOrganizationsService,
    organizationId,
    queryClient,
  ]);

  const organization =
    organizations.find((entry) => entry.id === organizationId) ?? null;
  const organizationLabel = organization?.label ?? '';
  const row: WebhookRow | null = organizationId
    ? {
        id: organizationId,
        label: organizationLabel,
        logoUrl: organization?.logoUrl ?? null,
        settings,
      }
    : null;

  if (isEditing && row) {
    return (
      <>
        <ConnectorsModalTrail
          onBack={() => setIsEditing(false)}
          trail={[{ label: organizationLabel }]}
        />
        <div
          className="flex flex-col gap-10"
          data-agent-confirm="Changes where publish events are sent and how they are signed"
          data-testid="webhook-edit-page"
        >
          <SettingsSection title={translate('endpoint')}>
            <SettingsRow
              description={translate('whenOffNoEventsAreSent')}
              label={translate('sendEvents')}
            >
              <Switch
                aria-label={translate('sendEvents')}
                isChecked={form.isWebhookEnabled}
                onCheckedChange={(checked) =>
                  setForm((current) => ({
                    ...current,
                    isWebhookEnabled: checked,
                  }))
                }
              />
            </SettingsRow>
            <SettingsRow htmlFor="webhook-endpoint" label={translate('url')}>
              <Input
                id="webhook-endpoint"
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    webhookEndpoint: event.target.value,
                  }))
                }
                placeholder={translate('httpsExampleComWebhooksGenfeed')}
                value={form.webhookEndpoint}
              />
            </SettingsRow>
            <SettingsRow
              description={translate('leaveBlankToKeepThe')}
              htmlFor="webhook-secret"
              label={translate('signingSecret')}
            >
              <Input
                id="webhook-secret"
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    webhookSecret: event.target.value,
                  }))
                }
                type="password"
                value={form.webhookSecret}
              />
            </SettingsRow>
          </SettingsSection>

          <SettingsSection
            description={translate('noneTickedSendsEveryEvent')}
            title={translate('events')}
          >
            {WEBHOOK_EVENT_GROUPS.map((group) => (
              <SettingsRow
                key={group.key}
                label={translate(`eventGroups.${group.key}`)}
              >
                <div className="flex flex-wrap gap-x-4 gap-y-2 sm:justify-end">
                  {group.events.map((event) => (
                    <Checkbox
                      aria-label={EVENT_LABELS[event]}
                      isChecked={selectedEvents.has(event)}
                      key={event}
                      label={translate(`eventNames.${EVENT_NAME_KEYS[event]}`)}
                      onCheckedChange={() => toggleEvent(event)}
                    />
                  ))}
                </div>
              </SettingsRow>
            ))}
          </SettingsSection>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-6">
            <Text as="span" className="text-sm text-muted-foreground">
              {deliveryStatus
                ? translate('lastDelivery', {
                    date: formatDate(
                      deliveryStatus.completedAt ?? deliveryStatus.queuedAt,
                    ),
                    status: formatHttpStatus(deliveryStatus),
                  })
                : translate('nothingSentYet')}
            </Text>
            <div className="flex items-center gap-2">
              <Button
                icon={<Send />}
                isDisabled={!isWebhookConfigured}
                isLoading={isTesting}
                label={translate('sendTest')}
                onClick={testDelivery}
                size={ButtonSize.SM}
                tooltip={
                  isWebhookConfigured
                    ? undefined
                    : translate('saveAnEnabledEndpointBefore')
                }
                variant={ButtonVariant.SECONDARY}
              />
              <Button
                isLoading={isSaving}
                label={translate('save')}
                onClick={saveSettings}
                size={ButtonSize.SM}
              />
            </div>
          </div>
        </div>
      </>
    );
  }

  return (
    <AppTable<WebhookRow>
      actions={[
        {
          ariaLabel: (item) =>
            translate('editEndpoint', { organization: item.label }),
          icon: <Pencil aria-hidden="true" />,
          onClick: () => setIsEditing(true),
          tooltip: translate('edit'),
        },
      ]}
      ariaLabel={translate('endpoints')}
      columns={[
        {
          header: translate('columns.organization'),
          key: 'label',
          render: (item) => (
            <span className="flex items-center gap-2">
              <BrandAvatar
                alt={item.label}
                name={item.label}
                size="xs"
                src={item.logoUrl}
              />
              <span className="font-medium">{item.label}</span>
            </span>
          ),
          sortable: false,
          subtext: (item) =>
            item.settings?.webhookEndpoint ? (
              <code className="font-mono text-xs">
                {item.settings.webhookEndpoint}
              </code>
            ) : (
              translate('noEndpointYet')
            ),
        },
        {
          header: translate('columns.events'),
          key: 'events',
          render: (item) => (
            <span className="text-sm">
              {item.settings?.webhookEndpoint
                ? (item.settings.webhookEventTypes?.length ?? 0) === 0
                  ? translate('allEvents')
                  : String(item.settings.webhookEventTypes?.length)
                : '-'}
            </span>
          ),
          sortable: false,
        },
        {
          header: translate('columns.lastDelivery'),
          key: 'lastDelivery',
          render: (item) => {
            const status = item.settings?.webhookDeliveryStatus;
            return status ? (
              <TableDateCell value={status.completedAt ?? status.queuedAt} />
            ) : (
              <span className="text-sm text-muted-foreground">-</span>
            );
          },
          sortable: false,
        },
        {
          header: translate('columns.status'),
          key: 'status',
          render: (item) => {
            const state = getEndpointState(item.settings);
            return (
              <Badge variant={ENDPOINT_STATE_VARIANT[state]}>
                {translate(`endpointState.${state}`)}
              </Badge>
            );
          },
          sortable: false,
        },
      ]}
      getRowKey={(item) => item.id}
      isLoading={isLoading}
      items={row && settings ? [row] : []}
      onRowClick={() => setIsEditing(true)}
    />
  );
}
