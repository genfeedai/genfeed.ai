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
import { useOptionalModalOrganizationScope } from '@/components/shell/modal-organization-scope.context';
import { UnsavedChanges } from '@/features/settings/components/UnsavedChanges';
import MixedBadge from '@/features/settings/modal/MixedBadge';
import {
  areStringSetsEqual,
  resolveMultiOrgField,
} from '@/features/settings/modal/multi-org-settings.util';
import { SettingsModalTrail } from '@/features/settings/modal/settings-modal-trail.context';
import type {
  WebhookFormState,
  WebhookRow,
} from '@/features/settings/props/webhooks-content.props';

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
 * grouped by what they are about, then Send test and Save. In "All
 * organizations" mode, the table lists every organization and offers bulk
 * editing with Mixed indicators and confirmation (#12762).
 */
export default function SettingsWebhooksPage() {
  const translate = useTranslations('pages.connectors.webhooks');
  const translateMultiOrg = useTranslations('common.settings.multiOrg');

  const { organizationId, isReady } = useBrand();
  const { organizations } = useRoutedOrganization();
  const modalScope = useOptionalModalOrganizationScope();
  const isAllOrganizations = Boolean(modalScope?.isAllOrganizations);
  const allSettings = modalScope?.fulfilledSettings ?? [];
  // null = table view, 'all' = bulk edit all orgs, or an org id for single-org edit.
  const [editingTarget, setEditingTarget] = useState<string | null>(null);
  const [editedMultiOrgFields, setEditedMultiOrgFields] = useState<
    Set<keyof WebhookFormState>
  >(() => new Set());
  const queryClient = useQueryClient();
  // The settings read through React Query, so coming back to the page paints
  // the cached endpoint at once and refreshes it in the background.
  const settingsQuery = useAuthedQuery<
    OrganizationsService,
    IOrganizationSetting
  >({
    enabled: !isAllOrganizations && Boolean(organizationId) && isReady,
    queryFn: (service) => service.getSettings(organizationId),
    queryKey: webhookSettingsQueryKey(organizationId),
    service: (token: string) => OrganizationsService.getInstance(token),
  });

  const isEditingAll = isAllOrganizations && editingTarget === 'all';
  const editingOrgId =
    editingTarget && editingTarget !== 'all'
      ? editingTarget
      : isAllOrganizations
        ? ''
        : organizationId;
  const settings = isAllOrganizations
    ? editingOrgId
      ? (modalScope?.getSettingsForOrganization(editingOrgId) ?? null)
      : null
    : (settingsQuery.data ?? null);
  const isLoading = isAllOrganizations
    ? Boolean(modalScope?.isLoadingAllSettings)
    : settingsQuery.isPending;
  const { error: loadError } = settingsQuery;

  const multiOrgWebhookState = useMemo(() => {
    if (!isAllOrganizations) {
      return null;
    }
    return {
      isWebhookEnabled: resolveMultiOrgField(allSettings, (entry) =>
        Boolean(entry.isWebhookEnabled),
      ),
      webhookEndpoint: resolveMultiOrgField(
        allSettings,
        (entry) => entry.webhookEndpoint ?? '',
      ),
      webhookEventTypes: resolveMultiOrgField(
        allSettings,
        (entry) => entry.webhookEventTypes ?? [],
        areStringSetsEqual,
      ),
    };
  }, [allSettings, isAllOrganizations]);

  const toMultiOrgForm = useCallback((): WebhookFormState => {
    if (!multiOrgWebhookState) {
      return initialForm;
    }
    return {
      isWebhookEnabled:
        multiOrgWebhookState.isWebhookEnabled.kind === 'uniform'
          ? multiOrgWebhookState.isWebhookEnabled.value
          : false,
      webhookEndpoint:
        multiOrgWebhookState.webhookEndpoint.kind === 'uniform'
          ? multiOrgWebhookState.webhookEndpoint.value
          : '',
      webhookEventTypes:
        multiOrgWebhookState.webhookEventTypes.kind === 'uniform'
          ? multiOrgWebhookState.webhookEventTypes.value
          : [],
      webhookSecret: '',
    };
  }, [multiOrgWebhookState]);

  const [form, setForm] = useState<WebhookFormState>(() => toForm(settings));
  // The settings the form was last seeded from. Fresh settings re-seed the
  // form while it is untouched, so a background refresh never wipes what the
  // user is typing; another organization always re-seeds it.
  const [formSource, setFormSource] = useState({
    editingTarget,
    organizationId,
    settings,
  });
  if (
    formSource.settings !== settings ||
    formSource.organizationId !== organizationId ||
    formSource.editingTarget !== editingTarget
  ) {
    setFormSource({ editingTarget, organizationId, settings });
    if (isEditingAll) {
      setForm(toMultiOrgForm());
      setEditedMultiOrgFields(new Set());
    } else if (
      formSource.organizationId !== organizationId ||
      formSource.editingTarget !== editingTarget ||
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
    if (!loadError || isAllOrganizations) {
      return;
    }
    logger.error('Failed to load webhook settings', loadError);
    NotificationsService.getInstance().error('Failed to load webhook settings');
  }, [isAllOrganizations, loadError]);

  const markMultiOrgFieldEdited = useCallback(
    (field: keyof WebhookFormState) => {
      setEditedMultiOrgFields((current) => {
        if (current.has(field)) {
          return current;
        }
        const next = new Set(current);
        next.add(field);
        return next;
      });
    },
    [],
  );

  const toggleEvent = useCallback(
    (event: OrganizationWebhookEventType) => {
      markMultiOrgFieldEdited('webhookEventTypes');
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
    },
    [markMultiOrgFieldEdited],
  );

  const isEnabledMixed =
    isEditingAll &&
    multiOrgWebhookState?.isWebhookEnabled.kind === 'mixed' &&
    !editedMultiOrgFields.has('isWebhookEnabled');
  const isEndpointMixed =
    isEditingAll &&
    multiOrgWebhookState?.webhookEndpoint.kind === 'mixed' &&
    !editedMultiOrgFields.has('webhookEndpoint');
  const isEventsMixed =
    isEditingAll &&
    multiOrgWebhookState?.webhookEventTypes.kind === 'mixed' &&
    !editedMultiOrgFields.has('webhookEventTypes');

  const saveSettings = useCallback(async () => {
    if (isEditingAll && modalScope) {
      const payload: Partial<IOrganizationSetting> = {};
      if (!isEnabledMixed) {
        payload.isWebhookEnabled = form.isWebhookEnabled;
      }
      if (!isEndpointMixed) {
        payload.webhookEndpoint = form.webhookEndpoint.trim() || undefined;
      }
      if (!isEventsMixed) {
        payload.webhookEventTypes = form.webhookEventTypes;
      }
      const secret = form.webhookSecret.trim();
      if (secret) {
        payload.webhookSecret = secret;
      }

      if (!isEndpointMixed && !isEnabledMixed) {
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
      }

      if (Object.keys(payload).length === 0) {
        return;
      }

      setIsSaving(true);
      try {
        const service =
          (await getOrganizationsService()) as OrganizationsService;
        const outcome = await modalScope.confirmMultiOrgWrite({
          execute: (org) => service.patchSettings(org.id, payload),
        });
        if (!outcome.cancelled) {
          for (const entry of outcome.succeeded) {
            queryClient.setQueriesData<IOrganizationSetting>(
              { queryKey: webhookSettingsQueryKey(entry.organization.id) },
              entry.result,
            );
          }
          if (outcome.succeeded.length > 0 && outcome.failed.length === 0) {
            setEditingTarget(null);
          }
        }
      } finally {
        setIsSaving(false);
      }
      return;
    }

    const targetOrgId = editingOrgId;
    if (!targetOrgId || !settings) {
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

      const nextSettings = await service.patchSettings(targetOrgId, payload);
      queryClient.setQueriesData<IOrganizationSetting>(
        { queryKey: webhookSettingsQueryKey(targetOrgId) },
        nextSettings,
      );
      if (isAllOrganizations && modalScope) {
        await modalScope.refreshAllSettings();
      }
      // The saved settings become the form, which also clears the secret.
      setForm(toForm(nextSettings));
      setEditingTarget(null);
      NotificationsService.getInstance().success('Webhook settings saved');
    } catch (error) {
      logger.error('Failed to save webhook settings', error);
      NotificationsService.getInstance().error(
        'Failed to save webhook settings',
      );
    } finally {
      setIsSaving(false);
    }
  }, [
    editingOrgId,
    form,
    getOrganizationsService,
    isAllOrganizations,
    isEditingAll,
    isEnabledMixed,
    isEndpointMixed,
    isEventsMixed,
    modalScope,
    queryClient,
    settings,
  ]);

  const testDelivery = useCallback(async () => {
    const targetOrgId = editingOrgId;
    if (!targetOrgId || isEditingAll) {
      return;
    }

    setIsTesting(true);

    try {
      const service = (await getOrganizationsService()) as OrganizationsService;
      const status = await service.testWebhookDelivery(targetOrgId, {
        event: form.webhookEventTypes[0],
      });
      queryClient.setQueriesData<IOrganizationSetting>(
        { queryKey: webhookSettingsQueryKey(targetOrgId) },
        (current) =>
          current
            ? {
                ...current,
                webhookDeliveryStatus: status,
              }
            : current,
      );
      if (isAllOrganizations && modalScope) {
        await modalScope.refreshAllSettings();
      }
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
    editingOrgId,
    form.webhookEventTypes,
    getOrganizationsService,
    isAllOrganizations,
    isEditingAll,
    modalScope,
    queryClient,
  ]);

  const rows: WebhookRow[] = useMemo(() => {
    if (isAllOrganizations && modalScope) {
      return modalScope.organizations.map((org) => ({
        id: org.id,
        label: org.label,
        logoUrl: org.logoUrl ?? null,
        settings: modalScope.getSettingsForOrganization(org.id),
      }));
    }
    const organization =
      organizations.find((entry) => entry.id === organizationId) ?? null;
    if (!organizationId || !settings) {
      return [];
    }
    return [
      {
        id: organizationId,
        label: organization?.label ?? '',
        logoUrl: organization?.logoUrl ?? null,
        settings,
      },
    ];
  }, [isAllOrganizations, modalScope, organizationId, organizations, settings]);

  // A row opens once its organization's settings have loaded; editing before
  // that would start from an empty form and save it over the real endpoint.
  // An editor already open steps back to the table while they reload, as
  // when the scope switches to All organizations.
  const editingRow =
    editingTarget && editingTarget !== 'all'
      ? (rows.find((entry) => entry.id === editingTarget && entry.settings) ??
        null)
      : null;
  const openRow = (item: WebhookRow) => {
    if (item.settings) setEditingTarget(item.id);
  };

  if (isEditingAll || editingRow) {
    const trailLabel = isEditingAll
      ? translateMultiOrg('allOrganizationsLabel', {
          count: modalScope?.organizations.length ?? 0,
        })
      : (editingRow?.label ?? '');

    return (
      <>
        <SettingsModalTrail
          onBack={() => setEditingTarget(null)}
          trail={[{ label: trailLabel }]}
        />
        <div
          className="flex flex-col gap-10"
          data-agent-confirm="Changes where publish events are sent and how they are signed"
          data-testid="webhook-edit-page"
        >
          <UnsavedChanges
            isDirty={
              isEditingAll
                ? editedMultiOrgFields.size > 0
                : !isSameForm(form, toForm(settings))
            }
          />
          <SettingsSection title={translate('endpoint')}>
            <SettingsRow
              badge={
                isEnabledMixed ? (
                  <MixedBadge testId="mixed-badge-webhook-enabled" />
                ) : null
              }
              description={translate('whenOffNoEventsAreSent')}
              label={translate('sendEvents')}
            >
              <Switch
                aria-label={translate('sendEvents')}
                isChecked={form.isWebhookEnabled}
                onCheckedChange={(checked) => {
                  markMultiOrgFieldEdited('isWebhookEnabled');
                  setForm((current) => ({
                    ...current,
                    isWebhookEnabled: checked,
                  }));
                }}
              />
            </SettingsRow>
            <SettingsRow
              badge={
                isEndpointMixed ? (
                  <MixedBadge testId="mixed-badge-webhook-endpoint" />
                ) : null
              }
              htmlFor="webhook-endpoint"
              label={translate('url')}
            >
              <Input
                id="webhook-endpoint"
                onChange={(event) => {
                  markMultiOrgFieldEdited('webhookEndpoint');
                  setForm((current) => ({
                    ...current,
                    webhookEndpoint: event.target.value,
                  }));
                }}
                placeholder={
                  isEndpointMixed
                    ? translateMultiOrg('mixed')
                    : translate('httpsExampleComWebhooksGenfeed')
                }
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
            title={
              <span className="inline-flex items-center gap-2">
                {translate('events')}
                {isEventsMixed ? (
                  <MixedBadge testId="mixed-badge-webhook-events" />
                ) : null}
              </span>
            }
          >
            {WEBHOOK_EVENT_GROUPS.map((group) => (
              <SettingsRow
                key={group.key}
                label={translate(`eventGroups.${group.key}`)}
              >
                <div className="flex flex-wrap gap-x-4 gap-y-2 sm:justify-end">
                  {group.events.map((event) => {
                    const eventName = translate(
                      `eventNames.${EVENT_NAME_KEYS[event]}`,
                    );
                    return (
                      // "Failed" alone is ambiguous across groups, so the name
                      // says the group too, in the reader's language.
                      <Checkbox
                        aria-label={translate('eventLabel', {
                          event: eventName,
                          group: translate(`eventGroups.${group.key}`),
                        })}
                        isChecked={selectedEvents.has(event)}
                        key={event}
                        label={eventName}
                        onCheckedChange={() => toggleEvent(event)}
                      />
                    );
                  })}
                </div>
              </SettingsRow>
            ))}
          </SettingsSection>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-6">
            {isEditingAll ? (
              <span />
            ) : (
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
            )}
            <div className="flex items-center gap-2">
              {isEditingAll ? null : (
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
              )}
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
    <div className="flex flex-col gap-4">
      {isAllOrganizations ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p
            className="text-sm text-muted-foreground"
            data-testid="multi-org-scope-summary"
          >
            {translateMultiOrg('scopeSummary', {
              count: rows.length,
            })}
          </p>
          <Button
            data-testid="webhooks-edit-all"
            icon={<Pencil aria-hidden="true" className="size-3.5" />}
            label={translateMultiOrg('editAll')}
            onClick={() => setEditingTarget('all')}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
          />
        </div>
      ) : null}
      <AppTable<WebhookRow>
        actions={[
          {
            ariaLabel: (item) =>
              translate('editEndpoint', { organization: item.label }),
            icon: <Pencil aria-hidden="true" />,
            isDisabled: (item) => !item.settings,
            onClick: openRow,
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
        items={rows}
        onRowClick={openRow}
      />
    </div>
  );
}
