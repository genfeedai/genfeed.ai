'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { webhookSettingsSchema } from '@genfeedai/client/schemas/integrations/webhook.schema';
import type { ButtonVariant } from '@genfeedai/contracts';
import {
  ORGANIZATION_WEBHOOK_EVENT_TYPES,
  type OrganizationWebhookEventType,
} from '@genfeedai/contracts/api-types/contracts';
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
import Card from '@ui/card/Card';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { Switch } from '@ui/primitives/switch';
import { Text } from '@ui/typography/text';
import { RefreshCw, Send } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { WebhookFormState } from '@/features/settings/props/webhooks-content.props';

const SECONDARY_BUTTON_VARIANT = 'secondary' as ButtonVariant;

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

function statusVariant(
  status?: IWebhookDeliveryStatus['status'],
): 'default' | 'success' | 'warning' | 'destructive' | 'secondary' {
  switch (status) {
    case 'delivered':
      return 'success';
    case 'queued':
      return 'secondary';
    case 'rejected':
      return 'warning';
    case 'failed':
      return 'destructive';
    default:
      return 'default';
  }
}

export default function SettingsWebhooksPage() {
  const translate = useTranslations('pages.connectors.webhooks');

  const { organizationId, isReady } = useBrand();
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

  return (
    <div className="grid gap-4">
      <Card label={translate('outboundWebhookEndpoint')}>
        {isLoading ? (
          <div data-testid="webhook-form-loading">
            <SkeletonCard showImage={false} />
          </div>
        ) : (
          <div
            className="grid gap-4"
            data-agent-confirm="Changes where publish events are sent and how they are signed"
          >
            <Switch
              isChecked={form.isWebhookEnabled}
              label={translate('enableEndpoint')}
              description={translate('disabledEndpointsDoNotReceive')}
              onCheckedChange={(checked) =>
                setForm((current) => ({
                  ...current,
                  isWebhookEnabled: checked,
                }))
              }
            />

            <div className="grid gap-2">
              <Label htmlFor="webhook-endpoint">
                {translate('endpointUrl')}
              </Label>
              <Input
                id="webhook-endpoint"
                placeholder={translate('httpsExampleComWebhooksGenfeed')}
                value={form.webhookEndpoint}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    webhookEndpoint: event.target.value,
                  }))
                }
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="webhook-secret">
                {translate('signingSecret')}
              </Label>
              <Input
                id="webhook-secret"
                type="password"
                placeholder={translate('leaveBlankToKeepThe')}
                value={form.webhookSecret}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    webhookSecret: event.target.value,
                  }))
                }
              />
            </div>

            <div className="grid gap-2">
              <div className="flex items-center justify-between gap-3">
                <Label>{translate('events')}</Label>
                <span className="text-xs text-muted-foreground">
                  {translate('noSelectionMeansEveryEvent')}
                </span>
              </div>
              <div className="grid gap-2 md:grid-cols-2">
                {ORGANIZATION_WEBHOOK_EVENT_TYPES.map((event) => (
                  <Checkbox
                    key={event}
                    isChecked={selectedEvents.has(event)}
                    label={EVENT_LABELS[event]}
                    onCheckedChange={() => toggleEvent(event)}
                  />
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                icon={<RefreshCw />}
                isLoading={isSaving}
                onClick={saveSettings}
              >
                {translate('save')}
              </Button>
              <Button
                icon={<Send />}
                isDisabled={!isWebhookConfigured}
                isLoading={isTesting}
                onClick={testDelivery}
                variant={SECONDARY_BUTTON_VARIANT}
              >
                {translate('testDelivery')}
              </Button>
              {!isWebhookConfigured ? (
                <Text as="span" className="text-xs text-foreground/60">
                  {translate('saveAnEnabledEndpointBefore')}
                </Text>
              ) : null}
            </div>
          </div>
        )}
      </Card>

      <Card
        label={translate('deliveryStatus')}
        headerAction={
          deliveryStatus ? (
            <Badge variant={statusVariant(deliveryStatus.status)}>
              {deliveryStatus.status}
            </Badge>
          ) : null
        }
      >
        {isLoading ? (
          <div data-testid="webhook-delivery-loading">
            <SkeletonCard showImage={false} />
          </div>
        ) : (
          <dl className="grid gap-3 text-sm md:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">{translate('event')}</dt>
              <dd className="font-medium">{deliveryStatus?.event ?? 'None'}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">
                {translate('deliveryId')}
              </dt>
              <dd className="break-all font-mono text-xs">
                {deliveryStatus?.deliveryId ?? 'None'}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{translate('queued')}</dt>
              <dd>{formatDate(deliveryStatus?.queuedAt)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">
                {translate('completed')}
              </dt>
              <dd>{formatDate(deliveryStatus?.completedAt)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{translate('attempt')}</dt>
              <dd>
                {typeof deliveryStatus?.attempt === 'number'
                  ? deliveryStatus.attempt
                  : 'Unknown'}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">
                {translate('httpStatus')}
              </dt>
              <dd>{formatHttpStatus(deliveryStatus)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{translate('error')}</dt>
              <dd>{deliveryStatus?.error ?? 'None'}</dd>
            </div>
          </dl>
        )}
      </Card>
    </div>
  );
}
