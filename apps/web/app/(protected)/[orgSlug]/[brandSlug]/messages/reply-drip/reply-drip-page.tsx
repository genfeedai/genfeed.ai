'use client';

import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import {
  ButtonSize,
  ButtonVariant,
  formatPlatformLabel,
} from '@genfeedai/contracts';
import type { SocialPlatform } from '@genfeedai/contracts/interfaces';
import type { SocialReplyCampaignModel } from '@genfeedai/models/social/social-reply-campaign.model';
import type { SocialReplyCampaignTransition } from '@services/social/reply-campaigns.service';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import Card from '@ui/card/Card';
import Container from '@ui/layout/container/Container';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Alert } from '@ui/primitives/alert';
import type { BadgeProps } from '@ui/primitives/badge';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { Progress } from '@ui/primitives/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Textarea } from '@ui/primitives/textarea';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import type { ReplyCampaignDraft } from '@/features/messages/props/reply-campaigns-panel.props';
import { useReplyCampaigns } from './use-reply-campaigns';

/** Reply drip — throttled outbound replies (Messages module). */

const EMPTY_DRAFT: ReplyCampaignDraft = {
  bodyTemplate: '',
  maxPerDay: '50',
  maxPerHour: '10',
  messageType: 'reply',
  minDelaySeconds: '60',
  name: '',
  platform: 'instagram',
};

const STATUS_VARIANTS: Record<string, BadgeProps['variant']> = {
  cancelled: 'secondary',
  completed: 'success',
  draft: 'outline',
  failed: 'destructive',
  paused: 'warning',
  running: 'info',
};

const MESSAGE_TYPE_OPTIONS: Array<{
  labelKey: 'publicReply' | 'directMessage';
  value: ReplyCampaignDraft['messageType'];
}> = [
  { labelKey: 'publicReply', value: 'reply' },
  { labelKey: 'directMessage', value: 'dm' },
];

function formatRunTime(
  value: string | null | undefined,
  locale: string,
): string | null {
  const date = new Date(value ?? '');
  return Number.isNaN(date.getTime())
    ? null
    : date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
}

function getAvailableTransitions(
  status: string,
): SocialReplyCampaignTransition[] {
  switch (status) {
    case 'draft':
      return ['start'];
    case 'running':
      return ['pause', 'cancel'];
    case 'paused':
      return ['resume', 'cancel'];
    default:
      return [];
  }
}

function parsePositiveInt(value: string, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function describePacing(
  campaign: SocialReplyCampaignModel,
  translate: ReturnType<typeof useTranslations>,
): string {
  return translate('pacingSummary', {
    perDay: campaign.maxPerDay,
    perHour: campaign.maxPerHour,
    seconds: campaign.minDelaySeconds,
  });
}

function CampaignRow({
  busyCampaignId,
  campaign,
  onTransition,
}: {
  busyCampaignId: string | null;
  campaign: SocialReplyCampaignModel;
  onTransition: (
    campaignId: string,
    transition: SocialReplyCampaignTransition,
  ) => Promise<void>;
}) {
  const translate = useTranslations('pages.replyDrip');

  const locale = useLocale();
  const nextRunTime = formatRunTime(campaign.nextRunAt, locale);
  const transitions = getAvailableTransitions(campaign.status);
  const isBusy = busyCampaignId === campaign.id;

  return (
    <div
      className="space-y-3 rounded-lg border border-border p-3"
      data-testid={`reply-campaign-${campaign.id}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{campaign.name}</p>
          <p className="mt-0.5 text-xs text-gray-800">
            {describePacing(campaign, translate)}
          </p>
        </div>
        <Badge variant={STATUS_VARIANTS[campaign.status] ?? 'default'}>
          {translate(`status.${campaign.status}`)}
        </Badge>
      </div>

      <Progress value={campaign.progressPercent} />

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {translate('progressSummary', {
            failed: campaign.failedCount,
            sent: campaign.sentCount,
            skipped: campaign.skippedCount,
            total: campaign.totalRecipients,
          })}
        </span>
        {nextRunTime ? (
          <span>{translate('nextTick', { time: nextRunTime })}</span>
        ) : null}
      </div>

      {campaign.lastError ? (
        <InlineMessage size="xs" tone="error">
          {campaign.lastError}
        </InlineMessage>
      ) : null}

      {transitions.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {transitions.map((transition) => (
            <Button
              isDisabled={isBusy}
              isLoading={isBusy}
              key={transition}
              onClick={() => {
                void onTransition(campaign.id, transition);
              }}
              size={ButtonSize.SM}
              variant={ButtonVariant.GHOST}
            >
              {translate(`transition.${transition}`)}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

const platformOptions: SocialPlatform[] = [
  'instagram',
  'facebook',
  'twitter',
  'threads',
  'linkedin',
];

export default function ReplyCampaignsPage() {
  const translate = useTranslations('pages.replyDrip');
  const translateTotal = useTranslations('ui.listTotals');
  const { openConfirm } = useConfirmModal();
  const [draft, setDraft] = useState<ReplyCampaignDraft>(EMPTY_DRAFT);
  const requestId = useRef<string | null>(null);
  const confirming = useRef(false);
  const {
    busyCampaignId,
    campaigns,
    audience,
    audienceChanged,
    choice,
    error,
    isCreating,
    isLoading,
    refresh,
    totals,
    createCampaign,
    transitionCampaign,
  } = useReplyCampaigns(draft);
  const selectedPlatform = draft.platform;
  const canCreate = Boolean(
    draft.name.trim() &&
      draft.bodyTemplate.trim() &&
      audience?.count &&
      !isCreating,
  );
  const summary = audience
    ? translate(
        audience.count < audience.total ? 'cappedRoster' : 'rosterSummary',
        {
          count: audience.count,
          total: audience.total,
          platform: formatPlatformLabel(selectedPlatform) ?? selectedPlatform,
          scope: translate(choice.brandId ? 'scopeBrand' : 'scopeOrganization'),
        },
      )
    : translate('checking');
  function handleCreate() {
    if (!canCreate || !audience || confirming.current) return;
    confirming.current = true;
    requestId.current ??= crypto.randomUUID();
    const input = {
      ...choice,
      requestId: requestId.current,
      audienceToken: audience.audienceToken,
      bodyTemplate: draft.bodyTemplate.trim(),
      name: draft.name.trim(),
      maxPerDay: parsePositiveInt(draft.maxPerDay, 50),
      maxPerHour: parsePositiveInt(draft.maxPerHour, 10),
      minDelaySeconds: parsePositiveInt(draft.minDelaySeconds, 60),
    };
    openConfirm({
      label: translate('confirmTitle', { name: input.name }),
      message:
        [
          translate(
            input.messageType === 'dm' ? 'directMessage' : 'publicReply',
          ),
          summary,
        ].join(' · ') +
        ' ' +
        translate('deliveryNote'),
      confirmLabel: translate('createDrip'),
      cancelLabel: translate('transition.cancel'),
      onClose: () => {
        confirming.current = false;
      },
      onConfirm: async () => {
        try {
          if (await createCampaign(input)) {
            requestId.current = null;
            setDraft(EMPTY_DRAFT);
          }
        } finally {
          confirming.current = false;
        }
      },
    });
  }

  return (
    <Container
      label={translate('replyDrip')}
      refresh={<ButtonRefresh onClick={refresh} isRefreshing={isLoading} />}
    >
      <div className="space-y-6">
        {error ? (
          <Alert data-testid="reply-campaigns-error" variant="destructive">
            {error}
          </Alert>
        ) : null}

        <Card label={translate('newReplyDrip')}>
          <Input
            label={translate('name')}
            onChange={(event) => {
              setDraft((current) => ({ ...current, name: event.target.value }));
            }}
            value={draft.name}
          />

          <div className="space-y-1.5">
            <Label
              htmlFor="reply-drip-body"
              className="text-sm font-medium text-foreground"
            >
              {translate('replyBody')}
            </Label>
            <Textarea
              id="reply-drip-body"
              onChange={(event) => {
                setDraft((current) => ({
                  ...current,
                  bodyTemplate: event.target.value,
                }));
              }}
              placeholder={translate('thanksForWatchingHereIs')}
              rows={4}
              value={draft.bodyTemplate}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label
                htmlFor="reply-drip-platform"
                className="text-sm font-medium text-foreground"
              >
                {translate('platform')}
              </Label>
              <Select
                onValueChange={(value) => {
                  setDraft((current) => ({
                    ...current,
                    platform: value as SocialPlatform,
                  }));
                }}
                value={selectedPlatform}
              >
                <SelectTrigger id="reply-drip-platform" className="w-full">
                  <SelectValue placeholder={translate('platform')} />
                </SelectTrigger>
                <SelectContent>
                  {platformOptions.map((option) => (
                    <SelectItem key={option} value={option}>
                      {formatPlatformLabel(option) ?? option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label
                htmlFor="reply-drip-message-type"
                className="text-sm font-medium text-foreground"
              >
                {translate('messageType')}
              </Label>
              <Select
                onValueChange={(value) => {
                  setDraft((current) => ({
                    ...current,
                    messageType: value as ReplyCampaignDraft['messageType'],
                  }));
                }}
                value={draft.messageType}
              >
                <SelectTrigger id="reply-drip-message-type" className="w-full">
                  <SelectValue placeholder={translate('messageType')} />
                </SelectTrigger>
                <SelectContent>
                  {MESSAGE_TYPE_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {translate(option.labelKey)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <Input
              label={translate('perHour')}
              onChange={(event) => {
                setDraft((current) => ({
                  ...current,
                  maxPerHour: event.target.value,
                }));
              }}
              type="number"
              value={draft.maxPerHour}
            />
            <Input
              label={translate('perDay')}
              onChange={(event) => {
                setDraft((current) => ({
                  ...current,
                  maxPerDay: event.target.value,
                }));
              }}
              type="number"
              value={draft.maxPerDay}
            />
            <Input
              label={translate('gapS')}
              onChange={(event) => {
                setDraft((current) => ({
                  ...current,
                  minDelaySeconds: event.target.value,
                }));
              }}
              type="number"
              value={draft.minDelaySeconds}
            />
          </div>

          {audienceChanged ? (
            <Alert variant="destructive">{translate('audienceChanged')}</Alert>
          ) : null}
          <div aria-live="polite" data-testid="reply-campaign-roster">
            <InlineMessage>{summary}</InlineMessage>
            <InlineMessage tone="muted" size="xs">
              {translate('deliveryNote')}
            </InlineMessage>
          </div>

          <div>
            <Button
              isDisabled={!canCreate}
              isLoading={isCreating}
              onClick={handleCreate}
              size={ButtonSize.SM}
            >
              {translate('createDrip')}
            </Button>
          </div>
        </Card>

        <Card label={translate('replyDrips')}>
          {campaigns.length === 0 && !isLoading ? (
            <p className="text-xs text-gray-800">
              {translate('noReplyDripsYetSync')}
            </p>
          ) : null}

          {campaigns.map((campaign) => (
            <CampaignRow
              busyCampaignId={busyCampaignId}
              campaign={campaign}
              key={campaign.id}
              onTransition={transitionCampaign}
            />
          ))}
          {totals.totalPages > 1 ? (
            <AutoPagination
              totals={totals}
              totalLabel={translateTotal('campaigns', {
                count: totals.totalDocs,
              })}
            />
          ) : null}
        </Card>
      </div>
    </Container>
  );
}
