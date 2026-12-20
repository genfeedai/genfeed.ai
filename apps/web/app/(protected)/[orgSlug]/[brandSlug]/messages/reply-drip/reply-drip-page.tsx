'use client';

import {
  ButtonSize,
  ButtonVariant,
  formatPlatformLabel,
} from '@genfeedai/contracts';
import type { SocialPlatform } from '@genfeedai/contracts/interfaces';
import type { SocialReplyCampaignModel } from '@genfeedai/models/social/social-reply-campaign.model';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import type { SocialReplyCampaignTransition } from '@services/social/reply-campaigns.service';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import Card from '@ui/card/Card';
import Container from '@ui/layout/container/Container';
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
import { useMemo, useState } from 'react';
import type {
  ReplyCampaignDraft,
  ReplyCampaignsPageProps,
} from '@/features/messages/props/reply-campaigns-panel.props';
import { useReplyCampaigns } from './use-reply-campaigns';

/** Reply drip — throttled outbound replies (Messages module). */

const EMPTY_DRAFT: ReplyCampaignDraft = {
  bodyTemplate: '',
  maxPerDay: '50',
  maxPerHour: '10',
  messageType: 'reply',
  minDelaySeconds: '60',
  name: '',
  platform: '',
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
  onTransition: ReplyCampaignsPageProps['onTransition'];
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

function ReplyCampaignsContent({
  busyCampaignId,
  campaigns,
  enrollableConversations,
  error,
  isCreating,
  isLoading,
  onCreate,
  onTransition,
}: ReplyCampaignsPageProps) {
  const translate = useTranslations('pages.replyDrip');

  const { pageScope } = useCollectionScope();
  const [draft, setDraft] = useState<ReplyCampaignDraft>(EMPTY_DRAFT);

  const platformOptions = useMemo(() => {
    return [
      ...new Set(
        enrollableConversations.map((conversation) => conversation.platform),
      ),
    ];
  }, [enrollableConversations]);

  const selectedPlatform: SocialPlatform | '' =
    draft.platform || (platformOptions[0] ?? '');

  const enrolledIds = useMemo(() => {
    if (!selectedPlatform) {
      return [];
    }

    return enrollableConversations
      .filter((conversation) => conversation.platform === selectedPlatform)
      .map((conversation) => conversation.id);
  }, [enrollableConversations, selectedPlatform]);

  const canCreate =
    Boolean(draft.name.trim()) &&
    Boolean(draft.bodyTemplate.trim()) &&
    Boolean(selectedPlatform) &&
    enrolledIds.length > 0 &&
    !isCreating;

  async function handleCreate() {
    if (!canCreate || !selectedPlatform) {
      return;
    }

    await onCreate({
      bodyTemplate: draft.bodyTemplate.trim(),
      conversationIds: enrolledIds,
      maxPerDay: parsePositiveInt(draft.maxPerDay, 50),
      maxPerHour: parsePositiveInt(draft.maxPerHour, 10),
      messageType: draft.messageType,
      minDelaySeconds: parsePositiveInt(draft.minDelaySeconds, 60),
      name: draft.name.trim(),
      platform: selectedPlatform,
    });

    setDraft(EMPTY_DRAFT);
  }

  const platformLabel = selectedPlatform
    ? (formatPlatformLabel(selectedPlatform) ?? selectedPlatform)
    : null;

  return (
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

        <p
          className="text-xs text-gray-800"
          data-testid="reply-campaign-roster"
        >
          {translate('rosterSummary', {
            count: enrolledIds.length,
            platform: platformLabel
              ? // ui-guard-allow:meta-line-separator -- part of one interpolated translation sentence
                ` · ${platformLabel}`
              : '',
            scope: translate(
              pageScope === 'org' ? 'scopeOrganization' : 'scopeBrand',
            ),
          })}
        </p>

        <div>
          <Button
            isDisabled={!canCreate}
            isLoading={isCreating}
            onClick={() => {
              void handleCreate();
            }}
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
            onTransition={onTransition}
          />
        ))}
      </Card>
    </div>
  );
}

export default function ReplyCampaignsPage() {
  const translate = useTranslations('pages.replyDrip');

  const replyCampaigns = useReplyCampaigns();

  return (
    <Container
      label={translate('replyDrip')}
      refresh={
        <ButtonRefresh
          onClick={replyCampaigns.refresh}
          isRefreshing={replyCampaigns.isLoading}
        />
      }
    >
      <ReplyCampaignsContent
        busyCampaignId={replyCampaigns.busyCampaignId}
        campaigns={replyCampaigns.campaigns}
        enrollableConversations={replyCampaigns.enrollableConversations}
        error={replyCampaigns.error}
        isCreating={replyCampaigns.isCreating}
        isLoading={replyCampaigns.isLoading}
        onCreate={replyCampaigns.createCampaign}
        onTransition={replyCampaigns.transitionCampaign}
      />
    </Container>
  );
}
