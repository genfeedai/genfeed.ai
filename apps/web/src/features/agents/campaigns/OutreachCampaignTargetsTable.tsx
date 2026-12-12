'use client';

import {
  CampaignTargetStatus,
  CampaignType,
  formatEnumLabel,
} from '@genfeedai/contracts';
import type { TableAction } from '@props/ui/display/table.props';
import type { CampaignTarget } from '@services/automation/outreach-campaigns.service';
import AppTable from '@ui/display/table/Table';
import TableDateCell from '@ui/display/table/TableDateCell';
import { Badge } from '@ui/primitives/badge';
import { InlineMessage } from '@ui/primitives/inline-message';
import { ExternalLink } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';

const targetStatusVariants: Record<
  string,
  'success' | 'warning' | 'secondary' | 'destructive'
> = {
  [CampaignTargetStatus.PENDING]: 'secondary',
  [CampaignTargetStatus.SCHEDULED]: 'secondary',
  [CampaignTargetStatus.PROCESSING]: 'warning',
  [CampaignTargetStatus.REPLIED]: 'success',
  [CampaignTargetStatus.SENT]: 'success',
  [CampaignTargetStatus.SKIPPED]: 'warning',
  [CampaignTargetStatus.FAILED]: 'destructive',
};

type Props = {
  campaignType: CampaignType;
  targets: CampaignTarget[];
  isRefreshing: boolean;
};

export default function OutreachCampaignTargetsTable({
  campaignType,
  targets,
  isRefreshing,
}: Props) {
  const translate = useTranslations('pages.outreachCampaign.targets');

  const targetColumns = useMemo(
    () => [
      {
        header: translate('author'),
        key: 'author',
        render: (target: CampaignTarget) => (
          <div className="flex flex-col">
            <span className="font-medium">@{target.authorUsername}</span>
            {target.matchedKeyword && (
              <span className="text-xs text-foreground/60">
                {translate('keyword')} {target.matchedKeyword}
              </span>
            )}
          </div>
        ),
      },
      {
        header: translate('content'),
        key: 'content',
        render: (target: CampaignTarget) => (
          <div className="max-w-xs truncate text-sm text-foreground/80">
            {target.contentText || '-'}
          </div>
        ),
      },
      {
        header: translate('status'),
        key: 'status',
        render: (target: CampaignTarget) => (
          <Badge variant={targetStatusVariants[target.status] || 'secondary'}>
            {formatEnumLabel(target.status)}
          </Badge>
        ),
      },
      {
        header: translate('engagement'),
        key: 'engagement',
        render: (target: CampaignTarget) => (
          <div className="flex flex-col text-sm">
            <span>
              {(target.likes || 0).toLocaleString()} {translate('likes')}
            </span>
            <span className="text-xs text-foreground/60">
              {(target.retweets || 0).toLocaleString()} {translate('rts')}
            </span>
          </div>
        ),
      },
      {
        header: translate('reply'),
        key: 'reply',
        // The reply itself opens from the row's icon action.
        render: (target: CampaignTarget) =>
          target.errorMessage ? (
            <InlineMessage as="span" role="none" tone="error">
              {target.errorMessage}
            </InlineMessage>
          ) : (
            '-'
          ),
      },
    ],
    [translate],
  );

  const targetActions = useMemo<TableAction<CampaignTarget>[]>(
    () => [
      {
        href: (target) => target.replyUrl || undefined,
        icon: <ExternalLink />,
        isExternal: true,
        tooltip: translate('viewReply'),
      },
    ],
    [translate],
  );

  const dmTargetColumns = useMemo(
    () => [
      {
        header: translate('recipient'),
        key: 'recipient',
        render: (target: CampaignTarget) => (
          <span className="font-medium">
            @{target.recipientUsername || target.authorUsername}
          </span>
        ),
      },
      {
        header: translate('dmMessage'),
        key: 'dmText',
        render: (target: CampaignTarget) => (
          <div className="max-w-xs truncate text-sm text-foreground/80">
            {target.dmText || '-'}
          </div>
        ),
      },
      {
        header: translate('status'),
        key: 'status',
        render: (target: CampaignTarget) => (
          <Badge variant={targetStatusVariants[target.status] || 'secondary'}>
            {formatEnumLabel(target.status)}
          </Badge>
        ),
      },
      {
        header: translate('sentAt'),
        key: 'sentAt',
        render: (target: CampaignTarget) => (
          <TableDateCell value={target.dmSentAt} />
        ),
      },
    ],
    [translate],
  );

  return (
    <div className="overflow-x-auto">
      <h3 className="mb-4 text-lg font-semibold">
        {campaignType === CampaignType.DM_OUTREACH ? 'Recipients' : 'Targets'} (
        {targets.length})
      </h3>
      <AppTable<CampaignTarget>
        items={targets}
        actions={
          campaignType === CampaignType.DM_OUTREACH ? undefined : targetActions
        }
        columns={
          campaignType === CampaignType.DM_OUTREACH
            ? dmTargetColumns
            : targetColumns
        }
        isLoading={isRefreshing}
        getRowKey={(target) => target.id}
        emptyLabel={
          campaignType === CampaignType.DM_OUTREACH
            ? 'No recipients added yet'
            : 'No targets added yet'
        }
      />
    </div>
  );
}
