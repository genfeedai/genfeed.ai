'use client';

import {
  ButtonSize,
  ButtonVariant,
  CampaignStatus,
  CampaignType,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { DATE_FORMATS, formatDate } from '@helpers/formatting/date/date.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { OutreachCampaign } from '@services/automation/outreach-campaigns.service';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import { createSummaryRowSidebar } from '@ui/display/table/summary-row-sidebar';
import AppTable from '@ui/display/table/Table';
import { Badge } from '@ui/primitives/badge';
import { Progress } from '@ui/primitives/progress';
import { Text } from '@ui/typography/text';
import { Check, Pause, Play, RefreshCw, Settings, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';

const typeLabels: Record<CampaignType, string> = {
  [CampaignType.MANUAL]: 'Manual',
  [CampaignType.DISCOVERY]: 'Discovery',
  [CampaignType.SCHEDULED_BLAST]: 'Scheduled',
  [CampaignType.DM_OUTREACH]: 'DM Outreach',
};

const statusVariants: Record<
  CampaignStatus,
  'success' | 'warning' | 'secondary' | 'destructive'
> = {
  [CampaignStatus.DRAFT]: 'secondary',
  [CampaignStatus.ACTIVE]: 'success',
  [CampaignStatus.PAUSED]: 'warning',
  [CampaignStatus.COMPLETED]: 'destructive',
};

type Props = {
  campaigns: OutreachCampaign[];
  isLoading: boolean;
  onStart: (campaign: OutreachCampaign) => void;
  onPause: (campaign: OutreachCampaign) => void;
  onComplete: (campaign: OutreachCampaign) => void;
  onDelete: (campaign: OutreachCampaign) => void;
};

export default function OutreachCampaignsTable({
  campaigns,
  isLoading,
  onStart,
  onPause,
  onComplete,
  onDelete,
}: Props) {
  const translateText = useTranslations('pages.outreachCampaign.table');

  const translate = useTranslations('pages.outreachCampaign');
  const rowSidebarT = useTranslations('ui.rowSidebar');
  const { href } = useOrgUrl();
  const columns = useMemo(
    () => [
      {
        header: translate('columnSequence'),
        key: 'name',
        render: (campaign: OutreachCampaign) => (
          <div className="flex flex-col">
            <span className="font-medium">{campaign.label}</span>
            <Text variant="eyebrow" size="xs">
              {typeLabels[campaign.campaignType]}
            </Text>
            {campaign.description && (
              <span className="text-sm text-foreground/60">
                {campaign.description}
              </span>
            )}
          </div>
        ),
      },
      {
        header: translateText('status'),
        key: 'status',
        render: (campaign: OutreachCampaign) => (
          <Badge variant={statusVariants[campaign.status]}>
            {campaign.status}
          </Badge>
        ),
      },
      {
        header: translateText('platform'),
        key: 'platform',
        render: (campaign: OutreachCampaign) => (
          <PlatformBadge platform={campaign.platform} />
        ),
      },
      {
        header: translateText('targets'),
        key: 'targets',
        render: (campaign: OutreachCampaign) => (
          <div className="flex flex-col text-sm">
            <span>
              {campaign.totalTargets.toLocaleString('en-US')}{' '}
              {translateText('total')}
            </span>
            <span className="text-xs text-foreground/60">
              {campaign.totalSuccessful.toLocaleString('en-US')}{' '}
              {translateText('replied')}
            </span>
          </div>
        ),
      },
      {
        header: translateText('progress'),
        key: 'progress',
        render: (campaign: OutreachCampaign) => {
          const total = campaign.totalTargets;
          const processed =
            campaign.totalSuccessful +
            campaign.totalFailed +
            campaign.totalSkipped;
          const percent = total > 0 ? Math.round((processed / total) * 100) : 0;

          return (
            <div className="flex flex-col gap-1">
              <Progress
                aria-label={`${percent}%`}
                className="w-24"
                tone="success"
                value={percent}
              />
              <span className="text-xs text-foreground/60">{percent}%</span>
            </div>
          );
        },
      },
      {
        header: translateText('rateLimits'),
        key: 'rateLimits',
        render: (campaign: OutreachCampaign) => (
          <div className="flex flex-col text-sm">
            <span>
              {campaign.rateLimits?.maxPerHour || 10}
              {translateText('hr')}
            </span>
            <span className="text-xs text-foreground/60">
              {campaign.rateLimits?.maxPerDay || 50}
              {translateText('day')}
            </span>
          </div>
        ),
      },
    ],
    [translate, translateText],
  );

  const actions = useMemo(
    () => [
      {
        icon: (campaign: OutreachCampaign) => {
          if (campaign.status === CampaignStatus.ACTIVE) {
            return <Pause />;
          }
          if (campaign.status === CampaignStatus.COMPLETED) {
            return <RefreshCw />;
          }
          return <Play />;
        },
        onClick: (campaign: OutreachCampaign) => {
          if (campaign.status === CampaignStatus.ACTIVE) {
            onPause(campaign);
          } else if (campaign.status !== CampaignStatus.COMPLETED) {
            onStart(campaign);
          }
        },
        size: ButtonSize.SM,
        tooltip: (campaign: OutreachCampaign) => {
          if (campaign.status === CampaignStatus.ACTIVE) {
            return 'Pause';
          }
          if (campaign.status === CampaignStatus.COMPLETED) {
            return 'Completed';
          }
          return 'Start';
        },
        variant: ButtonVariant.DEFAULT,
      },
      {
        icon: <Check />,
        onClick: onComplete,
        size: ButtonSize.SM,
        tooltip: translateText('markComplete'),
        variant: ButtonVariant.SECONDARY,
      },
      {
        // A link, so the sequence page is prepared as soon as the row action
        // is hovered or focused, and opens in a new tab.
        href: (campaign: OutreachCampaign) =>
          href(`${APP_ROUTES.MESSAGES.OUTREACH}/${campaign.id}`),
        icon: <Settings />,
        size: ButtonSize.SM,
        tooltip: translateText('configure'),
        variant: ButtonVariant.SECONDARY,
      },
      {
        icon: <Trash2 />,
        onClick: onDelete,
        size: ButtonSize.SM,
        tooltip: translateText('delete'),
        variant: ButtonVariant.DESTRUCTIVE,
      },
    ],
    [href, onStart, onPause, onComplete, onDelete, translateText],
  );

  const rowSidebar = useMemo(
    () =>
      createSummaryRowSidebar<OutreachCampaign>({
        getBadges: (campaign) => (
          <Badge variant={statusVariants[campaign.status]}>
            {campaign.status}
          </Badge>
        ),
        getFacts: (campaign) => [
          {
            id: 'platform',
            label: translate('summary.platform'),
            value: campaign.platform,
          },
          {
            id: 'type',
            label: translate('summary.type'),
            value: typeLabels[campaign.campaignType],
          },
          {
            id: 'targets',
            label: translate('summary.targets'),
            value: campaign.totalTargets.toLocaleString('en-US'),
          },
          {
            id: 'replied',
            label: translate('summary.replied'),
            value: campaign.totalSuccessful.toLocaleString('en-US'),
          },
          {
            id: 'failed',
            label: translate('summary.failed'),
            value: campaign.totalFailed.toLocaleString('en-US'),
          },
          {
            id: 'skipped',
            label: translate('summary.skipped'),
            value: campaign.totalSkipped.toLocaleString('en-US'),
          },
          {
            id: 'rateLimits',
            label: translate('summary.rateLimits'),
            value: translate('summary.rateLimitsValue', {
              perDay: campaign.rateLimits?.maxPerDay || 50,
              perHour: campaign.rateLimits?.maxPerHour || 10,
            }),
          },
          {
            id: 'startedAt',
            label: translate('summary.started'),
            value: formatDate(campaign.startedAt, DATE_FORMATS.DISPLAY_DATE),
          },
          {
            id: 'lastActivityAt',
            label: translate('summary.lastActivity'),
            value: formatDate(
              campaign.lastActivityAt,
              DATE_FORMATS.DISPLAY_DATE,
            ),
          },
        ],
        getId: (campaign) => campaign.id,
        getOpenHref: (campaign) =>
          href(`${APP_ROUTES.MESSAGES.OUTREACH}/${campaign.id}`),
        getSubtitle: (campaign) => campaign.description,
        getTitle: (campaign) => campaign.label,
        kind: 'campaign',
      }),
    [href, translate],
  );

  return (
    <div className="overflow-x-auto">
      <AppTable<OutreachCampaign>
        items={campaigns}
        columns={columns}
        actions={actions}
        isLoading={isLoading}
        getRowKey={(campaign) => campaign.id}
        getRowLink={(campaign) => ({
          href: href(`${APP_ROUTES.MESSAGES.OUTREACH}/${campaign.id}`),
          label: rowSidebarT('openNamed', { name: campaign.label }),
        })}
        rowSidebar={rowSidebar}
        emptyLabel={translate('empty')}
      />
    </div>
  );
}
